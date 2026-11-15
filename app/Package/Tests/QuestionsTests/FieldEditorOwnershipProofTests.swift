import AppKit
import Testing

@testable import Questions

/// Documents why independent input suites must share .exclusiveFieldEditor, not just MainActor.
@Suite(.exclusiveFieldEditor)
@MainActor
struct FieldEditorOwnershipProofTests {
  @Test
  func twoUnshownWindows() async throws {
    func mount(_ id: String) -> ChoiceTestHost {
      let card = QuestionCard(id: CardID(id), content: .recall(text: "Q", details: nil),
                              restored: nil)
      return ChoiceTestHost(card, height: 800)
    }
    let aFixture = mount("a")
    let bFixture = mount("b")
    defer { aFixture.close(); bFixture.close() }
    let a = aFixture.window
    let b = bFixture.window
    let ah = aFixture.host
    let bh = bFixture.host
    func fields(_ view: NSView) -> [NSTextField] {
      (view as? NSTextField).map { [$0] } ?? view.subviews.flatMap(fields)
    }
    func enabledAnswer(_ view: NSView) -> NSTextField? {
      fields(view).first { $0.placeholderString == "Type your answer…" && $0.isEnabled }
    }
    try await aFixture.wait("Both production recall answer fields are present and enabled") {
      ah.layoutSubtreeIfNeeded()
      bh.layoutSubtreeIfNeeded()
      return enabledAnswer(ah) != nil && enabledAnswer(bh) != nil
    }
    let af = try #require(enabledAnswer(ah))
    let bf = try #require(enabledAnswer(bh))
    try #require(a.makeFirstResponder(af))
    let ae = try #require(af.currentEditor())
    try #require(b.makeFirstResponder(bf))
    let be = try #require(bf.currentEditor())
    #expect(ae === be)
    #expect(af.currentEditor() == nil)
    #expect(a.firstResponder === a)
    #expect(!a.isVisible && !b.isVisible && !a.isKeyWindow && !b.isKeyWindow)
  }
}
