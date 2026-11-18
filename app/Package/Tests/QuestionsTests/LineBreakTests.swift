import AppKit
import Testing

@testable import Questions

@MainActor
struct LineBreakTests {
  @Test(arguments: [
    ("abcd", NSRange(location: 2, length: 0), "ab\ncd", 3),
    ("keep this out", NSRange(location: 4, length: 5), "keep\n out", 5),
    ("end", NSRange(location: 3, length: 0), "end\n", 4),
    ("\r", NSRange(location: 1, length: 0), "\r\n", 2),
    ("a\r", NSRange(location: 2, length: 0), "a\r\n", 3),
    ("a\rbc", NSRange(location: 2, length: 0), "a\r\nbc", 3),
    ("🙂界tail", NSRange(location: 2, length: 1), "🙂\ntail", 3),
  ])
  func insertsAtTheNativeSelectionAndMovesTheCaret(
    text: String, range: NSRange, expected: String, caret: Int
  ) {
    let editor = NSTextView()
    editor.string = text
    editor.setSelectedRange(range)

    #expect(LineBreak.insert(in: editor) == .handled)

    #expect(editor.string == expected)
    #expect(editor.selectedRange() == NSRange(location: caret, length: 0))
  }

  @Test func lineBreakUsesTheNativeUndoManager() throws {
    let editor = EditorWithUndoManager()
    editor.allowsUndo = true
    editor.string = "First"
    editor.setSelectedRange(NSRange(location: 1, length: 2))
    let undo = try #require(editor.undoManager)
    undo.beginUndoGrouping()
    #expect(LineBreak.insert(in: editor) == .handled)
    undo.endUndoGrouping()
    #expect(editor.string == "F\nst")
    try #require(undo.canUndo)
    undo.undo()
    #expect(editor.string == "First")
    try #require(undo.canRedo)
    undo.redo()
    #expect(editor.string == "F\nst")
  }

  @Test func leavesMarkedTextAndItsSelectionUntouched() throws {
    let editor = NSTextView()
    editor.string = "First"
    editor.setSelectedRange(NSRange(location: 5, length: 0))
    editor.setMarkedText(
      "かな", selectedRange: NSRange(location: 1, length: 0),
      replacementRange: NSRange(location: NSNotFound, length: 0))
    try #require(editor.hasMarkedText())
    let text = editor.string
    let marked = editor.markedRange()
    let selection = editor.selectedRange()

    #expect(LineBreak.insert(in: editor) == .ignored)

    #expect(editor.string == text)
    #expect(editor.hasMarkedText())
    #expect(editor.markedRange() == marked)
    #expect(editor.selectedRange() == selection)
  }
}

// An unattached NSTextView has no responder-chain undo manager. Supply a real one,
// without a second field-editor host or a menu action taking focus from a sibling test.
private final class EditorWithUndoManager: NSTextView {
  private let manager = UndoManager()
  override var undoManager: UndoManager? { manager }
}
