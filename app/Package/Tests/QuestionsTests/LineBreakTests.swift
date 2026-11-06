import SwiftUI
import Testing

@testable import Questions

@MainActor
struct LineBreakTests {
  @Test func insertsAtTheCaretAndMovesItPastTheNewline() {
    var text = "abcd"
    var selection: TextSelection? = TextSelection(insertionPoint: text.index(
      text.startIndex,
      offsetBy: 2
    ))
    LineBreak.insert(into: &text, selection: &selection)
    #expect(text == "ab\ncd")
    #expect(selection?.indices == .selection(
      text.index(text.startIndex, offsetBy: 3)..<text.index(text.startIndex, offsetBy: 3)
    ))
  }

  @Test func replacesASelectedRange() {
    var text = "keep this out"
    let start = text.index(text.startIndex, offsetBy: 4)
    var selection: TextSelection? = TextSelection(range: start..<text.index(start, offsetBy: 5))
    LineBreak.insert(into: &text, selection: &selection)
    #expect(text == "keep\n out")
  }

  @Test func appendsWhenTheCaretIsUnknown() {
    var text = "end"
    var selection: TextSelection?
    LineBreak.insert(into: &text, selection: &selection)
    #expect(text == "end\n")
    #expect(selection?.indices == .selection(text.endIndex..<text.endIndex))
  }
}
