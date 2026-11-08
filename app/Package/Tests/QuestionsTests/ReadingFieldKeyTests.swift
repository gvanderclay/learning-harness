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

  /// Upstream's Other is a single-line input where every Enter, with or without Shift,
  /// submits (LearnHarness `components/question-dock.tsx`, the Other `PathInput`).
  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func returnInTheOtherFieldSubmitsWithoutANewLine(shift: Bool) async throws {
    let card = QuestionCard(
      id: CardID("a"), content: .ask(
        text: "Which would you use?", details: nil,
        options: [.init(value: "lock", markdown: "A lock", description: nil)],
        multiSelect: false),
      restored: nil)
    card.toggleOther()
    var submissions: [CardSubmission] = []
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 600, height: 400),
      styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: QuestionCardView(card: card) { submissions.append($0) })
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer {
      window.contentView = nil
      window.close()
    }

    let field = try await textField("Your other answer", in: host)
    #expect(window.makeFirstResponder(field))
    try await type("Mine", into: window)
    try await key(shift ? .shift : [], into: window)
    // The submission runs in a task; wait for it, bounded, rather than for a fixed delay.
    let deadline = ContinuousClock.now + .seconds(5)
    while submissions.isEmpty, ContinuousClock.now < deadline {
      try await Task.sleep(for: .milliseconds(10))
    }
    #expect(card.draft.other == "Mine", "Return never adds a line to Other")
    #expect(submissions == [.answer(
      values: [], dontKnow: false, text: nil, other: "Mine",
      confidence: nil, thinking: nil, thinkingWhileReading: nil)])
  }

  private func readingField(in host: NSView) async throws -> NSTextField {
    try await textField("Whatever comes to mind as you read", in: host)
  }

  private func textField(_ placeholder: String, in host: NSView) async throws -> NSTextField {
    func visit(_ view: NSView) -> [NSTextField] {
      ((view as? NSTextField).map { [$0] } ?? []) + view.subviews.flatMap(visit)
    }
    let deadline = ContinuousClock.now + .seconds(5)
    while ContinuousClock.now < deadline {
      host.layoutSubtreeIfNeeded()
      if let field = visit(host).first(where: { $0.placeholderString == placeholder }) {
        return field
      }
      try await Task.sleep(for: .milliseconds(10))
    }
    throw NSError(domain: "ReadingFieldKeyTests", code: 1, userInfo: [
      NSLocalizedDescriptionKey: "No \(placeholder) field; text fields: \(visit(host).map(\.placeholderString))",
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
