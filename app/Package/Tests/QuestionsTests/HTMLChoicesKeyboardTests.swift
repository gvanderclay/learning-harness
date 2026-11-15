import AppKit
import Testing
import WebKit

@testable import Questions
@testable import WebKitTestSupport

@Suite(.serialized, .exclusiveFieldEditor)
@MainActor
struct HTMLChoicesKeyboardTests {
  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [false, true])
  func realInputKeysTraverseTheProductionMixedHost(multi: Bool, ask: Bool) async throws {
    let options = [CardOption(value: "a", markdown: "First", description: nil),
                   CardOption(value: "b", markdown: "Later", description: nil)]
    let card = QuestionCard(id: CardID("keys"), content: ask
      ? .ask(text: "Choose", details: nil, options: options, multiSelect: multi)
      : .probe(text: "Choose", details: nil, options: options, multiSelect: multi), restored: nil)
    card.toggle("a")
    let fixture = ChoiceTestHost(card)
    defer { fixture.close() }
    try await fixture.load()
    let web = try #require(fixture.web)
    try #require(fixture.window.makeFirstResponder(fixture.host))
    fixture.window.selectNextKeyView(nil)
    // The stem is a read-only WKView before the choice fragment. Its ordinary Tab
    // traversal enters the first/selected input in the next WKView.
    if fixture.window
      .firstResponder !== web { try await key("\t", code: 48, window: fixture.window) }
    try await fixture.wait("Tab entry into choices") {
      try await fixture.run("return document.activeElement.id;") as? String == "choice-0"
    }
    #expect(fixture.window.firstResponder === web)
    if multi {
      try await key(" ", code: 49, window: fixture.window)
      try await fixture.wait("Space toggles real checkbox") { card.draft.selected.isEmpty }
    } else {
      try await key("\u{f701}", code: 125, window: fixture.window)
      try await fixture.wait("Down selects next radio") { card.draft.selected == ["b"] }
    }
    let stops = (multi ? ["choice-1", ask ? "choice-other" : "choice-unknown"] : []) +
      (ask ? ["other-answer"] : [])
    for stop in stops {
      try await key("\t", code: 48, window: fixture.window)
      try await fixture.wait("Tab reaches \(stop)") {
        try await fixture.run("return document.activeElement.id;") as? String == stop
      }
    }
    try await key("\t", code: 48, window: fixture.window)
    try await fixture.wait("Tab leaves the complete list") { fixture.window.firstResponder !== web }
    if ask {
      func fields(_ view: NSView) -> [NSTextField] {
        (view as? NSTextField).map { [$0] } ?? view.subviews.flatMap(fields)
      }
      let thinking = try #require(fields(fixture.host).first {
        $0.placeholderString == "Why this answer? Whatever comes to mind."
      })
      // Crossing into SwiftUI's text field is asynchronous; wait for its real editor
      // before sending the reverse key, rather than racing a key-view proxy.
      try await fixture.wait("Your thinking owns its native field editor") {
        thinking.currentEditor() != nil && thinking.currentEditor() === fixture.window
          .firstResponder
      }
      try await key("\u{19}", code: 48, modifiers: .shift, window: fixture.window)
    } else {
      // The non-key host's SwiftUI slider proxy ignores synthetic Tab in either direction.
      // Use real AppKit backward traversal here; owner live Shift-Tab remains unchecked.
      fixture.window.selectPreviousKeyView(nil)
    }
    try await fixture.wait("backward traversal into the final web stop") {
      try await fixture.run("return document.activeElement.id;") as? String ==
        (ask ? "other-answer" : multi ? "choice-unknown" : "choice-1")
    }
    #expect(fixture.window.firstResponder === web)
    #expect(!fixture.window.isVisible && !fixture.window.isKeyWindow)
  }

  private func key(_ text: String, code: UInt16, modifiers: NSEvent.ModifierFlags = [],
                   window: NSWindow) async throws {
    for type in [NSEvent.EventType.keyDown, .keyUp] {
      let event = try #require(NSEvent.keyEvent(
        with: type, location: .zero, modifierFlags: modifiers, timestamp: 0,
        windowNumber: window.windowNumber, context: nil, characters: text,
        charactersIgnoringModifiers: text, isARepeat: false, keyCode: code
      ))
      window.sendEvent(event)
    }
  }
}
