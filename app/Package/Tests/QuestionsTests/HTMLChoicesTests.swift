import AppKit
import SwiftUI
import Testing
import WebKit

@testable import Questions
@testable import WebKitTestSupport

@Suite(.serialized, .exclusiveFieldEditor)
@MainActor
struct HTMLChoicesTests {
  private func card(multi: Bool = false, ask: Bool = false,
                    id: String = "choices") -> QuestionCard {
    let options =
      [CardOption(value: "a", markdown: "First **caller**", description: "Later callers wait."),
       CardOption(value: "b", markdown: "Every caller", description: nil)]
    return QuestionCard(id: CardID(id), content: ask
      ? .ask(text: "Choose", details: nil, options: options, multiSelect: multi)
      : .probe(text: "Choose", details: nil, options: options, multiSelect: multi), restored: nil)
  }

  @Test(arguments: [false, true])
  func realInputsDriveTheNativeDraftAndWholeRowsActivateExactlyOnce(multi: Bool) async throws {
    let card = card(multi: multi)
    let fixture = ChoiceTestHost(card)
    defer { fixture.close() }
    try await fixture.load()
    let types = try await fixture
      .run("return [...document.querySelectorAll('input')].map(input => input.type);") as? [String]
    #expect(types == [multi ? "checkbox" : "radio", multi ? "checkbox" : "radio", "radio"])
    _ = try await fixture.run("document.querySelector('[data-value=a]').click();")
    try await fixture.wait("row selection") { card.draft.selected == ["a"] && card.canSubmit }
    _ = try await fixture.run("document.querySelector('#choice-1').click();")
    try await fixture.wait("second input selection") {
      card.draft.selected == (multi ? ["a", "b"] : ["b"])
    }
    if multi {
      _ = try await fixture.run("document.querySelector('[data-value=b]').click();")
      try await fixture.wait("exactly one toggle") { card.draft.selected == ["a"] }
    }
    _ = try await fixture
      .run("document.querySelector('#choice-unknown').closest('.open-choice').click();")
    try await fixture
      .wait("unknown clears selections") { card.draft.dontKnow && card.draft.selected.isEmpty }
    #expect(card.submission() == .answer(values: [], dontKnow: true, text: nil, other: nil,
                                         confidence: nil, thinking: nil, thinkingWhileReading: nil))
    _ = try await fixture.run("document.querySelector('#choice-0').click();")
    try await fixture
      .wait("option clears unknown") { !card.draft.dontKnow && card.draft.selected == ["a"] }
    #expect(card.draft.confidenceIndex == 2)
  }

  @Test(arguments: [false, true])
  func otherRetainsItsTextAndDraftPatchesKeepTheInputCaretAndDOM(multi: Bool) async throws {
    let card = card(multi: multi, ask: true)
    let fixture = ChoiceTestHost(card)
    defer { fixture.close() }
    try await fixture.load()
    _ = try await fixture.run("""
    const editor = document.querySelector('#other-answer');
    window.originalEditor = editor;
    editor.focus();
    editor.value = 'My answer';
    editor.setSelectionRange(2, 4);
    editor.dispatchEvent(new InputEvent('input', {bubbles:true}));
    """)
    try await fixture
      .wait("Other native draft") {
        card.draft.other == "My answer" && card.otherSelected && card.canSubmit }
    card.draft.thinking = "An unrelated update"
    try await fixture.wait("equal echo preserves node and caret") {
      try await fixture.run("""
      const editor = document.querySelector('#other-answer');
      return editor === window.originalEditor && document.activeElement === editor &&
        editor.selectionStart === 2 && editor.selectionEnd === 4 && editor.value === 'My answer';
      """) as? Bool == true
    }
    _ = try await fixture.run("""
    const old = {...choiceSnapshot(), revision: 0, selected: ['a'], otherSelected: false, other: 'stale'};
    window.patchChoices(old);
    return true;
    """)
    #expect(try await fixture
      .run("return document.querySelector('#other-answer').value;") as? String == "My answer")
    _ = try await fixture.run("document.querySelector('#choice-0').click();")
    try await fixture.wait("known option chosen") { card.draft.selected == ["a"] }
    #expect(card.otherSelected == multi)
    #expect(card.draft.other == "My answer", "deselection retains Other text")
    if multi {
      _ = try await fixture.run("document.querySelector('#choice-other').click();")
      try await fixture.wait("Other checkbox toggled off") { !card.otherSelected }
    }
    _ = try await fixture.run("document.querySelector('#choice-other').click();")
    try await fixture.wait("Other restored") { card.otherSelected }
    #expect(card.draft.other == "My answer")
  }

  @Test
  func malformedStaleReorderedAndLockedMessagesAreRejected() async throws {
    let card = card(multi: true)
    let fixture = ChoiceTestHost(card)
    defer { fixture.close() }
    try await fixture.load()
    let bridge = try #require(fixture.bridge)
    let web = try #require(fixture.web)
    var payload = try #require(try await fixture.run("return choiceSnapshot();") as? [String: Any])
    payload["revision"] = 1
    payload["selected"] = ["a"]
    #expect(bridge.accept(payload, from: web))
    #expect(card.draft.selected == ["a"])
    #expect(!bridge.accept(payload, from: web), "duplicate revision is not a second toggle")
    let valid = payload
    for (key, value) in [("card", "old"), ("generation", "old"), ("selected", ["missing"]),
                         ("revision", 0), ("dontKnow", 1), ("kind", "execute")] as [(String, Any)] {
      payload = valid
      payload[key] = value
      if key != "revision" { payload["revision"] = 2 }
      #expect(!bridge.accept(payload, from: web), "reject \(key)")
      #expect(card.draft.selected == ["a"])
    }
    payload = valid
    payload["extra"] = "not admitted"
    payload["revision"] = 2
    #expect(!bridge.accept(payload, from: web))
    card.markSubmitting()
    payload = valid
    payload["revision"] = 2
    payload["selected"] = ["b"]
    #expect(!bridge.accept(payload, from: web))
    #expect(card.draft.selected == ["a"])
  }

  @Test
  func reloadAndCardSwitchRestoreOnlyTheirOwnNativeDraft() async throws {
    let card = card(ask: true)
    card.editOther("Retained")
    let fixture = ChoiceTestHost(card)
    defer { fixture.close() }
    try await fixture.load()
    let old = try #require(try await fixture.run("return choiceSnapshot();") as? [String: Any])
    let web = try #require(fixture.web)
    web.reload()
    try await fixture.wait("reload restores native draft with new generation") {
      guard let fresh = try? await fixture.run("return choiceSnapshot();") as? [String: Any]
      else { return false }
      return fresh["generation"] as? String != old["generation"] as? String &&
        fresh["other"] as? String == "Retained" && fresh["otherSelected"] as? Bool == true
    }
    let bridge = try #require(fixture.bridge)
    #expect(!bridge.accept(old, from: web))
    let next = self.card(multi: true, id: "next")
    next.toggle("b")
    bridge.update(
      card: next,
      view: web,
      disabled: false,
      height: .constant(24),
      onReady: {},
      onSubmit: {}
    )
    try await fixture.wait("new card restores its own draft") {
      guard let fresh = try await fixture.run("return choiceSnapshot();") as? [String: Any]
      else { return false }
      return fresh["card"] as? String == "next" && fresh["selected"] as? [String] == ["b"] &&
        fresh["other"] as? String == ""
    }
    #expect(!bridge.accept(old, from: web))
    #expect(next.draft.selected == ["b"] && next.draft.other.isEmpty)
  }

  @Test
  func nativeReturnWaitsForTheLatestDOMInput() async throws {
    let card = card(ask: true)
    card.editOther("Old")
    var submitted: [CardSubmission] = []
    let fixture = ChoiceTestHost(card) { answer in
      card.markSubmitting()
      submitted.append(answer)
    }
    defer { fixture.close() }
    try await fixture.load()
    // Model a last input whose asynchronous message has not arrived yet. The DOM contains
    // the answer and a newer input revision; native Submit must take the final snapshot.
    _ = try await fixture.run("""
    document.querySelector('#other-answer').value = 'Final input';
    choices.revision += 1;
    """)
    func fields(_ view: NSView) -> [NSTextField] {
      (view as? NSTextField).map { [$0] } ?? view.subviews.flatMap(fields)
    }
    let thinking = try #require(fields(fixture.host).first {
      $0.placeholderString == "Why this answer? Whatever comes to mind."
    })
    try #require(fixture.window.makeFirstResponder(thinking))
    for type in [NSEvent.EventType.keyDown, .keyUp] {
      let event = try #require(NSEvent.keyEvent(
        with: type, location: .zero, modifierFlags: [], timestamp: 0,
        windowNumber: fixture.window.windowNumber, context: nil, characters: "\r",
        charactersIgnoringModifiers: "\r", isARepeat: false, keyCode: 36
      ))
      fixture.window.sendEvent(event)
    }
    try await fixture.wait("native Submit after latest-input barrier") { submitted.count == 1 }
    #expect(submitted == [.answer(values: [], dontKnow: false, text: nil, other: "Final input",
                                  confidence: nil, thinking: nil, thinkingWhileReading: nil)])
    #expect(try await fixture
      .run("return document.querySelector('.open-choices').disabled;") as? Bool == true)
  }

  @Test(arguments: [false, true])
  func snapshotInFlightCannotSubmitAfterCardSwitchOrLock(switchCard: Bool) async throws {
    let card = card(ask: true)
    card.editOther("Before")
    let fixture = ChoiceTestHost(card)
    defer { fixture.close() }
    try await fixture.load()
    let bridge = try #require(fixture.bridge)
    let web = try #require(fixture.web)
    _ = try await fixture.run("""
    const snapshot = choiceSnapshot();
    window.freezeChoices = () => new Promise(resolve => {
      window.releaseSnapshot = () => resolve(snapshot);
    });
    """)
    let flushing = Task { await bridge.flush(card) }
    defer { flushing.cancel() }
    try await fixture.wait("snapshot await is in flight") {
      try await fixture.run("return typeof window.releaseSnapshot === 'function';") as? Bool == true
    }
    if switchCard {
      let next = self.card(multi: true, id: "replacement")
      bridge.update(card: next, view: web, disabled: false, height: .constant(24),
                    onReady: {}, onSubmit: {})
    } else {
      bridge.update(card: card, view: web, disabled: true, height: .constant(24),
                    onReady: {}, onSubmit: {})
    }
    _ = try await fixture.run("window.releaseSnapshot();")
    #expect(await flushing.value == false)
    #expect(!bridge.flushing)
    #expect(card.draft.other == "Before")
  }

  @Test
  func disabledBridgeRejectsSyntheticInputEvenBeforeTheDOMPatch() async throws {
    let card = card()
    let fixture = ChoiceTestHost(card)
    defer { fixture.close() }
    try await fixture.load()
    let bridge = try #require(fixture.bridge)
    let web = try #require(fixture.web)
    var snapshot = try #require(try await fixture.run("return choiceSnapshot();") as? [String: Any])
    snapshot["revision"] = 1
    snapshot["selected"] = ["a"]
    bridge.update(card: card, view: web, disabled: true, height: .constant(24),
                  onReady: {}, onSubmit: {})
    #expect(!bridge.accept(snapshot, from: web))
    #expect(card.draft.selected.isEmpty)
    #expect(await bridge.flush(card) == false)
  }

  @Test
  func composingReturnDoesNotSubmitAndOrdinaryReturnUsesTheBarrier() async throws {
    let card = card(ask: true)
    var submitted: [CardSubmission] = []
    let fixture = ChoiceTestHost(card) { submitted.append($0) }
    defer { fixture.close() }
    try await fixture.load()
    _ = try await fixture.run("""
    const editor = document.querySelector('#other-answer');
    editor.value = 'Composed';
    editor.dispatchEvent(new InputEvent('input', {bubbles:true}));
    editor.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', isComposing:true, bubbles:true}));
    """)
    try await fixture
      .wait("composed input to reach native draft") { card.draft.other == "Composed" }
    #expect(submitted.isEmpty)
    _ = try await fixture.run("""
    document.querySelector('#other-answer').dispatchEvent(
      new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true}));
    """)
    try await fixture.wait("Other Return submits") { submitted.count == 1 }
    #expect(submitted.first == card.submission())
  }

}
