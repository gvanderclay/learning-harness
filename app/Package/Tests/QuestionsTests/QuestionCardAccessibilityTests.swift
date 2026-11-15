import Testing

@testable import Questions
@testable import WebKitTestSupport

@Suite(.serialized)
@MainActor
struct QuestionCardAccessibilityTests {
  /// WebKit's offscreen AX subtree is unavailable; inspect the real input's accessible
  /// labelling and state here. The running-app agent tree is verified separately.
  @Test(.timeLimit(.minutes(1)))
  func multiSelectDontKnowHasItsOwnLabelAndSelectionState() async throws {
    let card = QuestionCard(id: CardID("p"), content: .probe(
      text: "Which requests share a fetch?", details: nil,
      options: [.init(value: "a", markdown: "Concurrent misses", description: nil)],
      multiSelect: true
    ), restored: nil)
    card.toggle("a")
    let fixture = ChoiceTestHost(card)
    defer { fixture.close() }
    try await fixture.load()
    let semantics = try #require(try await fixture.run("""
    const input = document.querySelector('#choice-unknown');
    return {type: input.type, label: document.getElementById(input.getAttribute('aria-labelledby')).textContent,
            checked: input.checked, disabled: input.disabled};
    """) as? [String: Any])
    #expect(semantics["type"] as? String == "radio")
    #expect(semantics["label"] as? String == "I don't know")
    #expect(semantics["checked"] as? Bool == false)
    _ = try await fixture.run("document.querySelector('#choice-unknown').click();")
    try await fixture
      .wait("unknown native selection") { card.draft.dontKnow && card.draft.selected.isEmpty }
    #expect(try await fixture
      .run("return document.querySelector('#choice-unknown').checked;") as? Bool == true)
    card.toggle("a")
    try await fixture.wait("native selection reflected in actual input") {
      try await fixture
        .run("return !document.querySelector('#choice-unknown').checked;") as? Bool == true
    }
    #expect(!card.draft.dontKnow)
  }
}
