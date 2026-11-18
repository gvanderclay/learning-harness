import AppKit
import ShortcutKit
import SwiftUI
import Testing
import WebKit

@testable import Questions
@testable import WebKitTestSupport

/// Shared production-signal polling for offscreen question fixtures; never a paint delay.
/// Diagnostics are evaluated at the deadline, so native setup can report each false predicate.
@MainActor
func waitForQuestionCondition(_ description: String, diagnostics: () -> String = { "" },
                              condition: () async throws -> Bool) async throws {
  let deadline = ContinuousClock.now + .seconds(20)
  while ContinuousClock.now < deadline {
    if try await condition() { return }
    try await Task.sleep(for: .milliseconds(20))
  }
  try #require(try await condition(), "Timed out: \(description); \(diagnostics())")
}

/// A real card in the same never-shown native host used by the existing question tests.
@MainActor
final class ChoiceTestHost {
  let card: QuestionCard
  let window: NSWindow
  let host: NSHostingView<AnyView>
  private(set) var web: WKWebView?
  private var readiness = "No fragments mounted"
  var bridge: ChoicesCoordinator? { web?.navigationDelegate as? ChoicesCoordinator }

  init(_ card: QuestionCard, width: Double = 600, height: Double = 1200,
       appearance: NSAppearance.Name = .aqua, shortcuts: ShortcutStore = .shared,
       submit: @escaping @MainActor (CardSubmission) async -> Void = { _ in }) {
    self.card = card
    window = NSWindow(contentRect: .init(x: 0, y: 0, width: width, height: height),
                      styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    host = NSHostingView(rootView: AnyView(QuestionCardView(card: card, shortcuts: shortcuts,
                                                            submit: submit)
        .padding(28).frame(maxHeight: .infinity, alignment: .top)
        .background(Color(nsColor: .textBackgroundColor))))
    host.appearance = NSAppearance(named: appearance)
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
  }

  func load() async throws {
    try await wait("production render/font/measure token and mounted fragment heights") {
      self.host.layoutSubtreeIfNeeded()
      CATransaction.flush()
      let fragments = self.webViews
      var states: [String] = []
      var candidate: WKWebView?
      var allReady = !fragments.isEmpty
      for web in fragments {
        let choices = web.navigationDelegate as? ChoicesCoordinator
        let token = choices?.ready ?? true
        let measured = try? await web.boundedJavaScript("""
        if (typeof window.measureLesson !== 'function' ||
            document.fonts.status !== 'loaded' ||
            !document.querySelector('#content .lesson-markdown')) return null;
        return window.measureLesson();
        """) as? Double
        self.host.layoutSubtreeIfNeeded()
        CATransaction.flush()
        let matches = measured.map { abs(web.bounds.height - max(24, $0)) <= 1 } ?? false
        let arrived = self.arrived(web)
        states
          .append("token=\(token), measured=\(String(describing: measured)), native=\(web.bounds.height), opacity=\(arrived)")
        allReady = allReady && token && matches && arrived
        if choices != nil { candidate = web }
      }
      self.readiness = states.joined(separator: "; ")
      guard allReady, let candidate else { return false }
      self.web = candidate
      return true
    }
  }

  func run(_ script: String, arguments: [String: Any] = [:]) async throws -> Any? {
    try await #require(web).boundedJavaScript(script, arguments: arguments)
  }

  func wait(_ description: String, condition: () async throws -> Bool) async throws {
    try await waitForQuestionCondition(description, diagnostics: {
      "\(self.readiness); responder=\(String(describing: self.window.firstResponder))"
    }, condition: condition)
  }

  var webViews: [WKWebView] {
    func visit(_ view: NSView) -> [WKWebView] {
      (view as? WKWebView).map { [$0] } ?? view.subviews.flatMap(visit)
    }
    return visit(host)
  }

  /// A mixed NSView cacheDisplay can omit all WK layers even after successful paint
  /// acknowledgements. Capture the real choices view directly, as LessonContentTests does.
  /// Installed WKSnapshotConfiguration.afterScreenUpdates defaults to true.
  func snapshotChoices() async throws -> NSBitmapImageRep {
    let view = try #require(web)
    let image = try #require(try await waitForWebKit("Choices snapshot") { wait in
      view.takeSnapshot(with: nil) { image, error in
        wait.settle(error.map { .failure($0) } ?? .success(WebKitValue(value: image)))
      }
    } as? NSImage)
    let tiff = try #require(image.tiffRepresentation)
    return try #require(NSBitmapImageRep(data: tiff))
  }

  func close() {
    webViews.forEach { $0.stopLoading() }
    window.contentView = nil
    window.close()
  }

  private func arrived(_ view: NSView) -> Bool {
    guard !view.isHiddenOrHasHiddenAncestor, let first = view.layer else { return false }
    var opacity: Float = 1
    var layer: CALayer? = first
    while let current = layer {
      opacity *= (current.presentation() ?? current).opacity
      layer = current.superlayer
    }
    return opacity > 0.999
  }
}
