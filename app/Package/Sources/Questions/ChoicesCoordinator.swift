import Observation
import ShortcutKit
import SwiftUI
import WebKit

/// The page owns DOM focus/caret, not the answer. Every event and asynchronous result is
/// scoped to the originating view, card and navigation generation.
@MainActor @Observable
final class ChoicesCoordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
  private(set) var flushing = false
  @ObservationIgnored private weak var view: WKWebView?
  @ObservationIgnored private var card: QuestionCard?
  @ObservationIgnored private var height: Binding<CGFloat>?
  @ObservationIgnored private var onReady: (@MainActor () -> Void)?
  @ObservationIgnored private var onSubmit: (@MainActor () -> Void)?
  @ObservationIgnored private var generation = UUID().uuidString
  @ObservationIgnored private var revision = 0
  /// The production choices-ready token: rich render, font readiness and final measurement.
  @ObservationIgnored private(set) var ready = false
  @ObservationIgnored private var disabled = false
  @ObservationIgnored private var secondary = "GrayText"
  @ObservationIgnored private var renderTask: Task<Void, Never>?
  @ObservationIgnored private var patchTask: Task<Void, Never>?
  @ObservationIgnored private var patchSerial = 0
  @ObservationIgnored private var shortcuts: ShortcutStore = .shared
  @ObservationIgnored private var sentSubmitChords: [ShortcutChord] = []
  @ObservationIgnored private var shortcutRevision = 0

  func update(card: QuestionCard, view: WKWebView, disabled: Bool, height: Binding<CGFloat>,
              secondary: String = "GrayText", shortcuts: ShortcutStore? = nil,
              onReady: @escaping @MainActor () -> Void,
              onSubmit: @escaping @MainActor () -> Void) {
    let changed = self.card !== card || self.view !== view
    self.card = card
    self.view = view
    if let shortcuts { self.shortcuts = shortcuts }
    self.disabled = disabled
    self.secondary = secondary
    self.height = height
    self.onReady = onReady
    self.onSubmit = onSubmit
    if changed {
      invalidate()
      if !view.isLoading, view.url != nil { render(view) }
    } else if ready {
      patch(view)
    }
  }

  private func invalidate() {
    generation = UUID().uuidString
    revision = 0
    shortcutRevision = 0
    sentSubmitChords = []
    ready = false
    renderTask?.cancel()
    patchTask?.cancel()
    renderTask = nil
    patchTask = nil
    flushing = false
  }

  func cancel(_ view: WKWebView) {
    guard self.view === view else { return }
    invalidate()
    self.view = nil
    card = nil
    height = nil
    onReady = nil
    onSubmit = nil
  }

  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    guard view === webView else { return }
    invalidate()
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard view === webView else { return }
    render(webView)
  }

  func webView(_ webView: WKWebView,
               decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    action.request.url?.absoluteString == LessonCoordinator.document.absoluteString &&
      (action.navigationType == .other || action.navigationType == .reload) ? .allow : .cancel
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    guard view === webView else { return }
    invalidate()
    webView.loadFileURL(LessonCoordinator.document,
                        allowingReadAccessTo: LessonCoordinator.directory)
  }

  static func submitChords(for card: QuestionCard, in shortcuts: ShortcutStore) -> [ShortcutChord] {
    guard case .ask = card.content else { return [] }
    return shortcuts.effectiveChords(.submitAnswer, context: .other)
  }

  private func state(_ card: QuestionCard) -> [String: Any] {
    let latest = Self.submitChords(for: card, in: shortcuts)
    if sentSubmitChords != latest {
      sentSubmitChords = latest
      shortcutRevision += 1
    }
    let chords = latest.map { chord -> [String: Any] in
      ["key": chord.key, "command": chord.command, "option": chord.option,
       "shift": chord.shift, "control": chord.control]
    }
    return ["selected": card.content.options.filter { card.draft.selected.contains($0.value) }
      .map(\.value),
      "dontKnow": card.draft.dontKnow, "otherSelected": card.otherSelected,
      "other": card.draft.other,
      "disabled": disabled || card.submissionPending || card.result != nil,
      "flushing": flushing,
      "revision": revision, "card": card.id.value, "generation": generation,
      "secondary": secondary,
      "submitChords": chords, "shortcutRevision": shortcutRevision]
  }

  private func render(_ view: WKWebView) {
    guard let card, self.view === view else { return }
    let generation = generation
    let options = card.content.options.map { option -> [String: Any] in
      var value: [String: Any] = ["value": option.value, "markdown": option.markdown]
      if let description = option.description { value["description"] = description }
      return value
    }
    let kind: String
    if case .probe = card.content { kind = "probe" } else { kind = "ask" }
    let payload: [String: Any] = ["options": options, "kind": kind,
                                  "multi": card.content.multiSelect, "state": state(card)]
    renderTask?.cancel()
    renderTask = Task { [weak self] in
      do {
        let result = try await view.callAsyncJavaScript("""
        window.renderChoices(payload);
        await document.fonts.ready;
        return window.measureChoices();
        """, arguments: ["payload": payload], in: nil, contentWorld: .page)
        guard let self, !Task.isCancelled, self.view === view, self.card === card,
              self.generation == generation else { return }
        self.ready = true
        self.acceptHeight(result)
        self.onReady?()
        self.patch(view)
      } catch {
        guard let self, !Task.isCancelled, self.generation == generation else { return }
        card.error = "Choices could not be loaded. Reopen the question to try again."
      }
    }
  }

  /// Coalesced paint/state patches. In JS an older acknowledgment cannot overwrite a
  /// newer in-flight edit, and an equal value is never assigned to the text input.
  private func patch(_ view: WKWebView) {
    patchSerial += 1
    guard patchTask == nil else { return }
    let generation = generation
    patchTask = Task { [weak self] in
      guard let self else { return }
      defer { if self.generation == generation { self.patchTask = nil } }
      while !Task.isCancelled, self.ready, self.view === view,
            self.generation == generation, let card = self.card {
        let serial = self.patchSerial
        _ = try? await view.callAsyncJavaScript("window.patchChoices(state);",
                                                arguments: ["state": self.state(card)], in: nil,
                                                contentWorld: .page)
        if serial == self.patchSerial { break }
      }
    }
  }

  @discardableResult
  func accept(_ raw: Any, from view: WKWebView) -> Bool {
    guard self.view === view, ready, !disabled, let card, card.result == nil,
          !card.submissionPending,
          let snapshot = ChoiceSnapshot.decode(raw), snapshot.card == card.id.value,
          snapshot.generation == generation, snapshot.revision > revision,
          ["draft", "submit"].contains(snapshot.kind),
          snapshot.valid(for: card) else { return false }
    revision = snapshot.revision
    snapshot.apply(to: card)
    patch(view)
    // The preference may already have changed while WebKit still displays the old
    // configuration. Keep valid input, but don't authorize that stale key.
    if snapshot.kind == "submit", snapshot.shortcutRevision == shortcutRevision,
       !sentSubmitChords.isEmpty,
       sentSubmitChords == Self.submitChords(for: card, in: shortcuts), card.canSubmit {
      onSubmit?()
    }
    return true
  }

  private func acceptHeight(_ raw: Any?) {
    guard let body = raw as? [String: Any], body["card"] as? String == card?.id.value,
          body["generation"] as? String == generation,
          let number = body["height"] as? Double, number.isFinite, number >= 0 else { return }
    let value = CGFloat(max(24, ceil(number)))
    if height?.wrappedValue != value { height?.wrappedValue = value }
  }

  func userContentController(_ userContentController: WKUserContentController,
                             didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame, let source = message.webView,
          source === view else { return }
    if message.name == "choicesInput" { accept(message.body, from: source) }
    if message.name == "choicesHeight", ready { acceptHeight(message.body) }
  }

  /// Freeze the DOM and read its latest complete input before creating a native submission.
  /// Revalidate identity, generation and native eligibility after the WebKit await.
  func flush(_ card: QuestionCard) async -> Bool {
    guard self.card === card, let view, ready, !disabled, !flushing else { return false }
    let generation = generation
    flushing = true
    do {
      let raw = try await view.callAsyncJavaScript("return window.freezeChoices();",
                                                   arguments: [:], in: nil, contentWorld: .page)
      guard !Task.isCancelled, self.view === view, self.card === card,
            self.generation == generation,
            !disabled, card.result == nil, !card.submissionPending,
            let raw, let snapshot = ChoiceSnapshot.decode(raw), snapshot.kind == "draft",
            snapshot.card == card.id.value, snapshot.generation == generation,
            snapshot.revision >= revision, snapshot.valid(for: card) else {
        if self.generation == generation { finishFlush(for: card) }
        return false
      }
      revision = snapshot.revision
      snapshot.apply(to: card)
      return true
    } catch {
      if self.generation == generation { finishFlush(for: card) }
      return false
    }
  }

  func finishFlush(for card: QuestionCard) {
    guard self.card === card else { return }
    flushing = false
    if let view, ready { patch(view) }
  }
}
