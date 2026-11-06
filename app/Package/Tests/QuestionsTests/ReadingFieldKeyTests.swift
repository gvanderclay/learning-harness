import AppKit
import SwiftUI
import Testing

@testable import Questions

/// Real AppKit key events through an unshown window: no desktop input, no ordered window.
@Suite(.serialized)
@MainActor
struct ReadingFieldKeyTests {
  /// Synthetic key events reach the reading field's key handler, which inserts Shift-Return's
  /// newline itself (a vertical SwiftUI TextField would otherwise end editing).
  @Test(.timeLimit(.minutes(1)))
  func shiftReturnAddsALineAndReturnOpensTheCheck() async throws {
    let card = QuestionCard(
      id: CardID("c"), content: .recall(text: "Which scope does the guard cover?", details: nil),
      restored: nil, role: .check)
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 600, height: 400),
      styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: QuestionCardView(card: card) { _ in })
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer {
      window.contentView = nil
      window.close()
    }

    let field = try await readingField(in: host)
    #expect(window.makeFirstResponder(field))
    try await type("First", into: window)
    try await key(.shift, into: window)
    #expect(card.draft.thinkingWhileReading == "First\n", "Shift-Return is a new line")
    try await type("x", into: window)
    #expect(card.draft.thinkingWhileReading == "First\nx", "typing continues after the new line")
    #expect(card.needsReveal, "Shift-Return leaves the check closed")

    try await key([], into: window)
    #expect(!card.needsReveal, "Return opens the check")
    #expect(card.draft.thinkingWhileReading == "First\nx", "opening keeps the thought")
  }

  private func readingField(in host: NSView) async throws -> NSTextField {
    func visit(_ view: NSView) -> [NSTextField] {
      ((view as? NSTextField).map { [$0] } ?? []) + view.subviews.flatMap(visit)
    }
    let deadline = ContinuousClock.now + .seconds(5)
    while ContinuousClock.now < deadline {
      host.layoutSubtreeIfNeeded()
      if let field = visit(host).first(where: {
        $0.placeholderString == "Whatever comes to mind as you read"
      }) {
        return field
      }
      try await Task.sleep(for: .milliseconds(10))
    }
    throw NSError(domain: "ReadingFieldKeyTests", code: 1, userInfo: [
      NSLocalizedDescriptionKey: "No reading field; text fields: \(visit(host).map(\.placeholderString))",
    ])
  }

  private func type(_ text: String, into window: NSWindow) async throws {
    for character in text {
      send(String(character), keyCode: 0, modifiers: [], to: window)
    }
    try await settle()
  }

  private func key(_ modifiers: NSEvent.ModifierFlags, into window: NSWindow) async throws {
    send("\r", keyCode: 36, modifiers: modifiers, to: window)
    try await settle()
  }

  private func send(
    _ characters: String, keyCode: UInt16, modifiers: NSEvent.ModifierFlags, to window: NSWindow
  ) {
    for type in [NSEvent.EventType.keyDown, .keyUp] {
      let event = NSEvent.keyEvent(
        with: type, location: .zero, modifierFlags: modifiers, timestamp: 0,
        windowNumber: window.windowNumber, context: nil, characters: characters,
        charactersIgnoringModifiers: characters, isARepeat: false, keyCode: keyCode)
      if let event { window.sendEvent(event) }
    }
  }

  /// Lets SwiftUI apply bindings from the field editor before asserting.
  private func settle() async throws {
    await withCheckedContinuation { continuation in
      DispatchQueue.main.async { continuation.resume() }
    }
    try await Task.sleep(for: .milliseconds(20))
  }
}
