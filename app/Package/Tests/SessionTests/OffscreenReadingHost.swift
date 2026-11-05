import AppKit
import Connection
import SwiftUI
import WebKit

@testable import Session

/// Drives the production view and renderer, never orders a window or sends desktop input.
@MainActor
final class OffscreenReadingHost {
  let window: NSWindow
  let model: SessionModel
  let host: NSHostingView<AnyView>
  let sink: AsyncThrowingStream<SessionUpdate, any Error>.Continuation
  var geometries: [ScrollGeometry] = []

  init() {
    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 587, height: 1114),
      styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: true
    )
    window.isReleasedWhenClosed = false
    let (stream, sink) = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
    self.sink = sink
    model = SessionModel(transport: .init(
      watch: { _ in stream },
      submit: { _, _, _ in throw ConnectionFailure.invalidResponse },
      abort: { _ in }
    ))
    host = NSHostingView(rootView: AnyView(EmptyView()))
    host.frame = NSRect(x: 0, y: 0, width: 587, height: 1114)
    window.contentView = host
    host.rootView = AnyView(
      SessionView(model: model)
        .onScrollGeometryChange(for: ScrollGeometry.self, of: { $0 }) { [weak self] _, next in
          self?.geometries.append(next)
        }
    )
  }

  func open(history: [ConversationItem]? = nil) async throws {
    let id = SessionID(String(repeating: "a", count: 32))
    sink.yield(.restored(.init(
      id: id, lab: "offscreen-scroll", revision: 0,
      history: history ?? [.text(
        id: "initial",
        author: .tutor,
        text: Self.passages,
        failed: false
      )],
      phase: .probe, continuation: nil
    )))
    sink.yield(.ended(revision: 0, continuation: nil))
    try await model.open(id)
  }

  func close() {
    model.close()
    sink.finish()
    for web in descendants(of: WKWebView.self) { web.stopLoading() }
    host.rootView = AnyView(EmptyView())
    window.contentView = nil
    window.close()
  }

  func descendants<T: NSView>(of type: T.Type) -> [T] {
    func visit(_ view: NSView) -> [T] {
      ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap(visit)
    }
    return host.subviews.flatMap(visit)
  }

  /// Deadline-bounded readiness polling, not a delay used to restore scroll position.
  func wait(_ description: String, until predicate: () -> Bool) async throws {
    let deadline = ContinuousClock.now + .seconds(8)
    while !predicate() {
      try Task.checkCancellation()
      guard ContinuousClock.now < deadline else {
        throw NSError(domain: "OffscreenReadingHost", code: 1, userInfo: [
          NSLocalizedDescriptionKey:
            "\(description); geometry callbacks=\(geometries.count), "
            + "native scrolls=\(descendants(of: NSScrollView.self).count), "
            + "webviews=\(descendants(of: WKWebView.self).count), "
            + "lastGeometry=\(geometries.suffix(4))",
        ])
      }
      host.layoutSubtreeIfNeeded()
      try await Task.sleep(for: .milliseconds(10))
    }
  }

  static let passages = (1...32).map {
    "### Passage \($0)\n\nReading marker \($0). "
      + String(repeating: "Independent cache readers share an in-flight result. ", count: 6)
  }.joined(separator: "\n\n")
}
