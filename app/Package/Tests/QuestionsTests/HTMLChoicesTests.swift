import AppKit
import ShortcutKit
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
    editor.focus();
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

  @Test(.timeLimit(.minutes(1)))
  func otherUpdatesBindingsWithoutReplacingTheFocusedEditorOrAcceptingStaleConfiguration()
    async throws
  {
    let suite = "HTMLChoicesTests-\(UUID())"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let shortcuts = ShortcutStore(defaults: defaults)
    let card = card(ask: true)
    var submitted: [CardSubmission] = []
    let fixture = ChoiceTestHost(card, shortcuts: shortcuts) { answer in
      card.markSubmitting()
      submitted.append(answer)
    }
    defer { fixture.close() }
    try await fixture.load()
    let web = try #require(fixture.web)
    try #require(fixture.window.makeFirstResponder(web))
    _ = try await fixture.run("""
    window.editor = document.querySelector('#other-answer');
    editor.focus();
    editor.value = 'My draft';
    editor.setSelectionRange(1, 3);
    editor.dispatchEvent(new InputEvent('input', {bubbles:true}));
    window.oldConfig = {shortcutRevision: choices.shortcutRevision, submitChords: choices.submitChords};
    window.sendOtherKey = options => !editor.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles:true, cancelable:true, ...options
    }));
    """)
    try await fixture.wait("initial Other draft") { card.draft.other == "My draft" }

    // Assign several times before the mixed host paints again. Only the final
    // effective array (one chord) may survive.
    for slot in shortcuts.slotLabels(.submitAnswer).indices {
      try #require(shortcuts.assign(nil, to: .submitAnswer, slot: slot) == nil)
    }
    try #require(shortcuts.assign(.init("y", command: true), to: .submitAnswer) == nil)
    try #require(shortcuts.assign(.init("j", command: true, shift: true), to: .submitAnswer) == nil)
    try await fixture.wait("latest shortcut configuration reached the existing page") {
      try await fixture
        .run("return choices.submitChords.map(chord => chord.key);") as? [String] == ["j"]
    }

    // An acknowledgment can carry a current draft revision but an older
    // shortcut configuration. It cannot resurrect the removed Return action.
    let preserved = try await fixture.run("""
    window.patchChoices({...choiceSnapshot(), ...oldConfig, disabled:false});
    return {
      same: editor === document.querySelector('#other-answer') && document.activeElement === editor,
      selection: [editor.selectionStart, editor.selectionEnd],
      draft: editor.value,
      oldHandled: sendOtherKey({key:'Enter'}),
      supersededHandled: sendOtherKey({key:'y', metaKey:true}),
      missingModifierHandled: sendOtherKey({key:'j', metaKey:true}),
      composingHandled: sendOtherKey({key:'J', metaKey:true, shiftKey:true, isComposing:true}),
      repeatedHandled: sendOtherKey({key:'J', metaKey:true, shiftKey:true, repeat:true}),
    };
    """) as? [String: Any]
    let values = try #require(preserved)
    #expect(values["same"] as? Bool == true)
    #expect(values["selection"] as? [Int] == [1, 3])
    #expect(values["draft"] as? String == "My draft")
    for key in ["oldHandled", "supersededHandled", "missingModifierHandled", "composingHandled"] {
      #expect(values[key] as? Bool == false, "\(key) must be ignored")
    }
    #expect(values["repeatedHandled"] as? Bool == true)

    let bridge = try #require(fixture.bridge)
    let queued = try #require(try await fixture.run("""
    return {...choiceSnapshot('submit'), revision: choices.revision + 1,
      shortcutRevision: choices.shortcutRevision};
    """) as? [String: Any])
    try #require(shortcuts.assign(nil, to: .submitAnswer) == nil)
    // Deliver a valid-but-stale keyboard message before the SwiftUI update.
    bridge.accept(queued, from: web)
    try await fixture.wait("clear reached the existing page") {
      try await fixture.run("return choices.submitChords.length;") as? Int == 0
    }
    #expect(try await fixture.run("return sendOtherKey({key:'J', metaKey:true, shiftKey:true});")
      as? Bool == false)
    #expect(submitted.isEmpty)

    try #require(shortcuts.assign(.init("j", command: true, shift: true), to: .submitAnswer) == nil)
    try await fixture.wait("reassigned shortcut reached the same editor") {
      try await fixture.run("return choices.submitChords.length;") as? Int == 1
    }
    // No native draft acknowledgment for the last edit: the keyboard and button
    // paths must still submit through the final-input barrier.
    _ = try await fixture.run("editor.value = 'Final input'; choices.revision += 1;")
    for type in [NSEvent.EventType.keyDown, .keyUp] {
      let event = try #require(NSEvent.keyEvent(
        with: type, location: .zero, modifierFlags: [.command, .shift], timestamp: 0,
        windowNumber: fixture.window.windowNumber, context: nil, characters: "J",
        charactersIgnoringModifiers: "J", isARepeat: false, keyCode: 38
      ))
      fixture.window.sendEvent(event)
    }
    try await fixture.wait("real rebound Other shortcut submits once") { submitted.count == 1 }
    #expect(submitted == [.answer(
      values: [], dontKnow: false, text: nil, other: "Final input",
      confidence: nil, thinking: nil, thinkingWhileReading: nil
    )])
    #expect(!fixture.window.isVisible && !fixture.window.isKeyWindow)
  }

  @Test(.timeLimit(.minutes(1)))
  func nativeButtonAndQueuedOtherKeyShareOneFinalSnapshot() async throws {
    _ = NSApplication.shared.perform(
      NSSelectorFromString("accessibilitySetValue:forAttribute:"),
      with: NSNumber(value: true), with: "AXEnhancedUserInterface" as NSString
    )
    let card = card(ask: true)
    card.editOther("Before")
    var submitted: [CardSubmission] = []
    let fixture = ChoiceTestHost(card) { answer in
      card.markSubmitting()
      submitted.append(answer)
    }
    defer { fixture.close() }
    try await fixture.load()
    let bridge = try #require(fixture.bridge)
    let web = try #require(fixture.web)
    let queued = try #require(try await fixture.run("""
    const freeze = window.freezeChoices;
    window.freezes = 0;
    window.freezeChoices = () => {
      window.freezes++;
      return new Promise(resolve => { window.finishSnapshot = () => resolve(freeze()); });
    };
    choices.revision += 1;
    return choiceSnapshot('submit');
    """) as? [String: Any])
    let press = NSSelectorFromString("accessibilityPerformPress")
    func submitButton(_ node: NSObject, depth: Int = 0) -> NSObject? {
      let label = NSSelectorFromString("accessibilityLabel")
      if node.responds(to: label), node.responds(to: press),
         node.perform(label)?.takeUnretainedValue() as? String == "Submit answer" {
        return node
      }
      guard depth < 12 else { return nil }
      for accessor in ["accessibilityChildrenInNavigationOrder", "accessibilityChildren"] {
        let selector = NSSelectorFromString(accessor)
        if node.responds(to: selector),
           let children = node.perform(selector)?.takeUnretainedValue() as? [NSObject],
           let found = children.lazy.compactMap({ submitButton($0, depth: depth + 1) }).first {
          return found
        }
      }
      return nil
    }
    let button = try #require(submitButton(fixture.host))
    _ = button.perform(press)
    try await fixture.wait("native Submit button entered the snapshot barrier") {
      guard bridge.flushing else { return false }
      return try await fixture.run("return typeof finishSnapshot === 'function';") as? Bool == true
    }
    // Model the matched key's snapshot already queued to native when the button
    // was pressed. It may acknowledge input but must not start another freeze.
    #expect(bridge.accept(queued, from: web))
    _ = try await fixture.run("""
    document.querySelector('#other-answer').value = 'Final text';
    window.finishSnapshot();
    """)
    try await fixture.wait("the single native submission settles") { submitted.count == 1 }
    #expect(try await fixture.run("return freezes;") as? Int == 1)
    #expect(submitted == [.answer(
      values: [], dontKnow: false, text: nil, other: "Final text",
      confidence: nil, thinking: nil, thinkingWhileReading: nil
    )])
  }

  @Test(.timeLimit(.minutes(1)))
  func aNativeSnapshotDoesNotDisableOrReplaceOtherWhileComposing() async throws {
    let card = card(ask: true)
    card.editOther("Before")
    let fixture = ChoiceTestHost(card)
    defer { fixture.close() }
    try await fixture.load()
    let bridge = try #require(fixture.bridge)
    _ = try await fixture.run("""
    window.editor = document.querySelector('#other-answer');
    editor.focus();
    editor.dispatchEvent(new CompositionEvent('compositionstart', {bubbles:true}));
    editor.value = 'Ongoing';
    editor.setSelectionRange(1, 4);
    """)
    #expect(await bridge.flush(card) == false)
    #expect(!bridge.flushing)
    #expect(card.draft.other == "Before")
    let composing = try #require(try await fixture.run("""
    return {enabled: !choices.root.disabled, focused: document.activeElement === editor,
      value: editor.value, selection: [editor.selectionStart, editor.selectionEnd]};
    """) as? [String: Any])
    #expect(composing["enabled"] as? Bool == true)
    #expect(composing["focused"] as? Bool == true)
    #expect(composing["value"] as? String == "Ongoing")
    #expect(composing["selection"] as? [Int] == [1, 4])
    _ = try await fixture.run("""
    editor.dispatchEvent(new CompositionEvent('compositionend', {bubbles:true}));
    editor.dispatchEvent(new InputEvent('input', {bubbles:true}));
    """)
    #expect(await bridge.flush(card))
    #expect(card.draft.other == "Ongoing")
    bridge.finishFlush(for: card)
  }
}
