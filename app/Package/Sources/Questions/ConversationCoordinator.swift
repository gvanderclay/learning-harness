import ShortcutKit
import SwiftUI
import WebKit

@MainActor
final class ConversationCoordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
  private(set) var diagramFocus: DiagramFocusController?
  private let presentDiagram: (DiagramFocusController, NSWindow) -> Bool

  private let shortcuts: ShortcutStore

  init(
    shortcuts: ShortcutStore = .shared,
    presentDiagram: @escaping (DiagramFocusController, NSWindow) -> Bool = {
      $0.present(on: $1)
    }
  ) {
    self.shortcuts = shortcuts
    self.presentDiagram = presentDiagram
    super.init()
  }

  private let generation = UUID().uuidString
  private var revision = 0
  private var measurement = -1
  /// A Show less anchor from a measurement of an older revision. The renderer reports it once,
  /// so it carries over to the next accepted measurement instead of being lost with the stale one.
  private var pendingKeep: String?
  private var layoutChanged: ((ConversationLayout) -> Void)?
  private var sections: [LessonSection] = []
  private var handoffSection: String?
  private var handoffReady: ((String) -> Void)?
  private var ready = false
  private var cancelled = false
  private var retry = 0
  private var height: Binding<CGFloat>?
  private var failure: Binding<String?>?
  private var reviewLater: ((String) -> Void)?
  private var disclosureChanged: ((String, Bool) -> Void)?
  private var renderTask: Task<Void, Never>?

  func update(
    sections: [LessonSection], height: Binding<CGFloat>, failure: Binding<String?>,
    retry: Int, handoffSection: String? = nil,
    handoffReady: @escaping (String) -> Void = { _ in },
    disclosureChanged: @escaping (String, Bool) -> Void,
    layoutChanged: @escaping (ConversationLayout) -> Void = { _ in },
    reviewLater: @escaping (String) -> Void = { _ in }, view: WKWebView
  ) {
    self.reviewLater = reviewLater
    self.layoutChanged = layoutChanged
    self.height = height
    self.failure = failure
    self.disclosureChanged = disclosureChanged
    let changed = self.sections != sections || self.handoffSection != handoffSection
    self.handoffSection = handoffSection
    self.handoffReady = handoffReady
    let retryRequested = self.retry != retry
    self.sections = sections
    self.retry = retry
    guard !cancelled, changed || retryRequested else { return }
    revision += 1
    if retryRequested && !ready {
      view.loadFileURL(
        LessonCoordinator.document,
        allowingReadAccessTo: LessonCoordinator.directory
      )
    } else if ready {
      render(view)
    }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard !cancelled else { return }
    ready = true
    measurement = -1
    pendingKeep = nil
    render(webView)
  }

  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async
    -> WKNavigationActionPolicy
  {
    LessonCoordinator.allowsNavigation(
      to: navigationAction.request.url,
      type: navigationAction.navigationType
    )
      ? .allow : .cancel
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    loadFailed()
  }

  func webView(
    _ webView: WKWebView,
    didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    loadFailed()
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    loadFailed()
  }

  private func loadFailed() {
    guard !cancelled else { return }
    ready = false
    failure?.wrappedValue = "Content could not be loaded. Retry its display."
  }

  func cancel() {
    diagramFocus?.close()
    diagramFocus = nil
    cancelled = true
    renderTask?.cancel()
    renderTask = nil
    height = nil
    failure = nil
    disclosureChanged = nil
    reviewLater = nil
    layoutChanged = nil
    handoffReady = nil
  }

  private func current(_ raw: Any?) -> [String: Any]? {
    guard !cancelled, let value = raw as? [String: Any],
          value["generation"] as? String == generation,
          value["revision"] as? Int == revision else { return nil }
    return value
  }

  private func acceptHeight(_ raw: Any?, rendered: Bool = false) {
    let withholding = handoffSection != nil && !rendered
    if !cancelled, let value = raw as? [String: Any], value["generation"] as? String == generation,
       let reported = value["revision"] as? Int, reported <= revision,
       reported < revision || withholding, let keep = value["keep"] as? String {
      pendingKeep = keep
    }
    // ResizeObserver can beat the render/fonts round trip. Preserve explicit hold anchors,
    // but keep the old native height and card together until that render is measured.
    if withholding { return }
    guard let value = current(raw), value["contentApplied"] as? Bool == true,
          let number = value["height"] as? Double, number.isFinite, number >= 0 else { return }
    guard let serial = value["measurement"] as? Int, serial > measurement,
          let rawAnchors = value["anchors"] as? [[String: Any]] else { return }
    var anchors: [ConversationLayout.Anchor] = []
    var ids = Set<String>()
    for raw in rawAnchors {
      guard let id = raw["id"] as? String, ids.insert(id).inserted,
            let top = raw["top"] as? Double, top.isFinite,
            let size = raw["height"] as? Double, size.isFinite, size > 0 else { return }
      anchors.append(.init(id: id, top: top, height: size))
    }
    measurement = serial
    if let handoffSection, sections.contains(where: { $0.id == handoffSection }) {
      handoffReady?(handoffSection)
    }
    let keep = value["keep"] as? String ?? pendingKeep
    pendingKeep = nil
    // Notify before publishing the new native height: the reader still has the
    // old layout and the latest user position, not a stale async viewport sample.
    layoutChanged?(.init(height: number, anchors: anchors, keep: keep))
    let measured = CGFloat(number.rounded(.up))
    if height?.wrappedValue != measured { height?.wrappedValue = measured }
  }

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage
  ) {
    if message.name == "reviewLater", !cancelled, message.frameInfo.isMainFrame,
       let value = current(message.body), let id = value["id"] as? String,
       sections.contains(where: { Self.hasReviewLater($0.blocks, id: id) }) {
      reviewLater?(id)
    } else if message.name == "diagramFocus", !cancelled,
              message.frameInfo.isMainFrame, let view = message.webView,
              let parent = view.window, parent.attachedSheet == nil,
              let value = message.body as? [String: Any], let svg = value["svg"] as? String {
      let available = parent.contentLayoutRect.size
      let size = NSSize(width: max(360, available.width - 32),
                        height: max(240, available.height - 32))
      let focus = DiagramFocusController(svg: svg, size: size, shortcuts: shortcuts)
      if presentDiagram(focus, parent) {
        focus.onClose = { [weak self] in self?.diagramFocus = nil }
        diagramFocus = focus
      } else {
        focus.close()
      }
    } else if message.name == "conversationHeight" {
      acceptHeight(message.body)
    } else if message.name == "conversationDisclosure", !cancelled,
              let value = message.body as? [String: Any],
              value["generation"] as? String == generation,
              let displayedRevision = value["revision"] as? Int,
              displayedRevision >= 0, displayedRevision <= revision,
              let id = value["id"] as? String,
              let expanded = value["expanded"] as? Bool,
              sections
                .contains(where: { $0.id == id && Self.hasDisclosure($0.blocks) }) {
      disclosureChanged?(id, expanded)
    }
  }

  private static func hasReviewLater(_ blocks: [LessonBlock], id: String) -> Bool {
    blocks.contains { ($0.kind == .reviewLater && $0.text == id) || hasReviewLater(
      $0.children,
      id: id
    ) }
  }

  private static func hasDisclosure(_ blocks: [LessonBlock]) -> Bool {
    blocks.contains { $0.kind == .disclosure || $0.kind == .process || hasDisclosure($0.children) }
  }

  /// One in-flight render and one latest snapshot, not a queue of every text delta.
  private func render(_ view: WKWebView) {
    guard renderTask == nil, ready, !cancelled else { return }
    renderTask = Task { [weak self] in
      guard let self else { return }
      defer { self.renderTask = nil }
      while !Task.isCancelled && !self.cancelled && self.ready {
        let requested = self.revision
        do {
          try Task.checkCancellation()
          let payload = String(decoding: try JSONEncoder().encode(self.sections), as: UTF8.self)
          let result = try await view.callAsyncJavaScript(
            """
            window.renderConversation(JSON.parse(payload), generation, revision, handoff);
            await document.fonts.ready;
            return window.measureConversation();
            """,
            arguments: ["payload": payload, "generation": self.generation, "revision": requested,
                        "handoff": self.handoffSection.map { $0 as Any } ?? NSNull()],
            in: nil, contentWorld: .page
          )
          guard !Task.isCancelled, !self.cancelled else { return }
          if requested == self.revision {
            self.acceptHeight(result, rendered: true)
            self.failure?.wrappedValue = nil
          }
        } catch {
          guard !Task.isCancelled, !self.cancelled else { return }
          if requested == self.revision {
            self.failure?.wrappedValue = "Content could not be rendered. Retry its display."
          }
        }
        if requested == self.revision { return }
      }
    }
  }
}
