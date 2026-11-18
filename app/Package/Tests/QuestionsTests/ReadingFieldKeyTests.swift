import AppKit
import ShortcutKit
import SwiftUI
import Testing
import Vision

@testable import Questions
@testable import WebKitTestSupport

/// Real AppKit key events through an unshown window: no desktop input, no ordered window.
@Suite(.serialized, .exclusiveFieldEditor)
@MainActor
struct ReadingFieldKeyTests {
  /// The collapsed disc and revealed question share the reading column's leading edge.
  @Test(.timeLimit(.minutes(3)), arguments: [480.0, 980.0],
        [NSAppearance.Name.aqua, .darkAqua])
  func revealingACheckKeepsItsLeadingEdge(width: Double,
                                          appearance: NSAppearance.Name) async throws {
    let card = QuestionCard(
      id: CardID("c"), content: .recall(text: "Which scope does the guard cover?", details: nil),
      restored: nil, role: .check)
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: width, height: 600),
      styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: QuestionCardView(card: card) { _ in }
      .padding(.horizontal, 28)
      .background(Color(nsColor: .textBackgroundColor)))
    host.appearance = NSAppearance(named: appearance)
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer {
      window.contentView = nil
      window.close()
    }
    _ = try await readingField(in: host)
    func capture() async throws -> (NSBitmapImageRep, [RecognizedTextObservation]) {
      host.layoutSubtreeIfNeeded()
      let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: bitmap)
      return (bitmap, try await recognizeText(in: #require(bitmap.cgImage)))
    }
    func bounds(_ text: String, in observations: [RecognizedTextObservation]) throws -> CGRect {
      try #require(observations.first {
        $0.topCandidates(1).first?.string.contains(text) == true
      }).boundingBox.cgRect
    }
    // The first drawn pixel along row `y`, before `limit` (a fraction of the width), in points.
    // Vision only finds the row: its boxes vary by a few points between runs and appearances.
    func leadingEdge(_ bitmap: NSBitmapImageRep, y: Int, before limit: Double) -> Double? {
      guard let background = bitmap.colorAt(x: 0, y: y)?.usingColorSpace(.deviceRGB),
            let firstPixel = (0..<Int(limit * Double(bitmap.pixelsWide))).first(where: { x in
              guard let color = bitmap.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB)
              else { return false }
              return max(abs(color.redComponent - background.redComponent),
                         abs(color.greenComponent - background.greenComponent),
                         abs(color.blueComponent - background.blueComponent)) > 0.03
            })
      else { return nil }
      return Double(firstPixel) * width / Double(bitmap.pixelsWide)
    }
    let (closed, observations) = try await capture()
    let title = try bounds("Check your understanding", in: observations)
    let teaser = try bounds("Which scope", in: observations)
    let y = Int((1 - (title.midY + teaser.midY) / 2) * Double(closed.pixelsHigh))
    // Scan across the disc's centre, before any text: this finds its visible leading edge.
    let closedLeading = try #require(leadingEdge(closed, y: y, before: title.minX))
    card.reveal()
    try await settle()
    // The revealed question arrives with a short fade and rise (`Motion`): read the first frame
    // in which its label is drawn: Vision can read a frame too faded for the pixel scan, so
    // wait for both. The label's own row, up to its end, starts at the open card's leading edge.
    // The 0.2 s arrival runs on the offscreen window's own clock: with the whole suite running in
    // parallel, frames captured more than 2 s after the reveal still showed none of the revealed
    // question. Wait for the label up to the 20 s the WebKit waits allow; a frame captured after the
    // deadline still counts, since one capture and its OCR can outlast the loop's clock.
    var openEdge: Double?
    let deadline = ContinuousClock.now + .seconds(20)
    while openEdge == nil {
      let last = ContinuousClock.now >= deadline
      let (bitmap, found) = try await capture()
      if let label = found.first(where: { $0.topCandidates(1).first?.string == "Check" }) {
        openEdge = leadingEdge(bitmap, y: Int((1 - label.boundingBox.cgRect.midY) * Double(bitmap
            .pixelsHigh)), before: label.boundingBox.cgRect.maxX)
      }
      if openEdge == nil {
        if last { break }
        try await settle()
      }
    }
    let openLeading = try #require(openEdge)
    #expect(abs(closedLeading - openLeading) < 2,
            "leading edge moved from \(closedLeading) to \(openLeading) pt")
  }

  /// At narrow and full reading widths, Open belongs with its title rather than at the far edge.
  @Test(.timeLimit(.minutes(3)), arguments: [480.0, 980.0],
        [NSAppearance.Name.aqua, .darkAqua])
  func collapsedCheckKeepsOpenBesideItsTitle(width: Double,
                                             appearance: NSAppearance.Name) async throws {
    let card = QuestionCard(
      id: CardID("c"), content: .recall(text: "Which scope does the guard cover?", details: nil),
      restored: nil, role: .check)
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: width, height: 200),
      styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let host = canvasHost(card, appearance: appearance)
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer {
      window.contentView = nil
      window.close()
    }
    _ = try await readingField(in: host)
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    let observations = try await recognizeText(in: #require(bitmap.cgImage))
    func bounds(of text: String) throws -> CGRect {
      for observation in observations {
        guard let candidate = observation.topCandidates(1).first,
              let range = candidate.string.range(of: text)
        else { continue }
        let box = candidate.boundingBox(for: range)
        return try #require(box).boundingBox.cgRect
      }
      throw NSError(domain: "ReadingFieldKeyTests", code: 2, userInfo: [
        NSLocalizedDescriptionKey: "No visible \(text)",
      ])
    }
    let title = try bounds(of: "Check your understanding")
    let open = try bounds(of: "Open")
    let gap = (open.minX - title.maxX) * host.bounds.width
    #expect(gap >= 0 && gap < 32, "Open should sit beside its title; gap \(gap) pt")
    #expect(abs(open.midY - title.midY) * host.bounds.height < 8)
    #expect(card.needsReveal, "rendering the invitation leaves the check closed")
  }

  /// Synthetic key events reach the reading field's key handler, which inserts Shift-Return's
  /// newline itself (a vertical SwiftUI TextField would otherwise end editing).
  @Test(.timeLimit(.minutes(1)), arguments: [
    NSEvent.ModifierFlags(), .command, .control, [.command, .shift], [.control, .shift], .option,
  ])
  func shiftReturnAddsALineAndReturnOpensTheCheck(modifiers: NSEvent.ModifierFlags) async throws {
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
    try #require(window.makeFirstResponder(field))
    func inputHasSettled(_ text: String) -> Bool {
      guard let editor = field.currentEditor() as? NSTextView,
            window.firstResponder === editor else { return false }
      return card.draft.thinkingWhileReading == text && editor.string == text &&
        editor.selectedRange() == NSRange(location: text.utf16.count, length: 0)
    }
    try await waitUntil("the reading field to become first responder") { inputHasSettled("") }
    for character in "First" {
      send(String(character), keyCode: 0, modifiers: [], to: window)
    }
    try await waitUntil("typed text and its caret to reach the reading field") {
      inputHasSettled("First")
    }
    send("\r", keyCode: 36, modifiers: .shift, to: window)
    // Confirm both the model and editor; the separate back-to-back test sends the next key
    // without waiting, exercising typing before SwiftUI can apply a view update.
    try await waitUntil("Shift-Return's newline and caret to reach the field editor") {
      inputHasSettled("First\n")
    }
    #expect(card.draft.thinkingWhileReading == "First\n", "Shift-Return is a new line")
    send("x", keyCode: 0, modifiers: [], to: window)
    try await waitUntil("typing after the newline to reach the reading field") {
      inputHasSettled("First\nx")
    }
    #expect(card.draft.thinkingWhileReading == "First\nx", "typing continues after the new line")
    #expect(card.needsReveal, "Shift-Return leaves the check closed")

    send("\r", keyCode: 36, modifiers: modifiers, to: window)
    try await waitUntil("Return to open the check") { !card.needsReveal }
    #expect(!card.needsReveal, "Return opens the check")
    #expect(card.draft.thinkingWhileReading == "First\nx", "opening keeps the thought")
  }

  /// The live preview exposed missing onSubmit handlers; exercise the actual field editor.
  @Test(.timeLimit(.minutes(1)), arguments: [
    "Type your answer…", "Why this answer? Whatever comes to mind.",
  ], [
    NSEvent.ModifierFlags(), .command, .control, [.command, .shift], [.control, .shift],
  ])
  func answerFieldsSubmitOnlyWhenReady(
    placeholder: String, modifiers: NSEvent.ModifierFlags
  ) async throws {
    let thinking = placeholder != "Type your answer…"
    let content: CardContent = thinking
      ? .probe(text: "Which first?", details: nil,
               options: [.init(value: "a", markdown: "A", description: nil)], multiSelect: false)
      : .recall(text: "What is shared?", details: nil)
    let card = QuestionCard(id: CardID("submit"), content: content, restored: nil)
    var submissions: [CardSubmission] = []
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 600, height: 800),
      styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: QuestionCardView(card: card) { submissions.append($0) })
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer { window.contentView = nil; window.close() }

    let field = try await textField(placeholder, in: host)
    try #require(window.makeFirstResponder(field))
    try await key(modifiers, into: window)
    #expect(submissions.isEmpty, "Return must respect canSubmit")
    if thinking { card.toggle("a") }
    try #require(window.makeFirstResponder(field))
    try await type("First", into: window)
    try await key(.shift, into: window)
    #expect(submissions.isEmpty, "Shift-Return is never a submission")
    #expect((thinking ? card.draft.thinking : card.draft.text) == "First\n")
    try #require(card.canSubmit)
    try await key(modifiers, into: window)
    try await waitUntil("Return to submit the ready answer") { submissions.count == 1 }
    #expect(submissions == [card.submission()])
    #expect(!window.isVisible)
    #expect(!window.isKeyWindow)
  }

  /// No run-loop turn between the keys: the next edit must use the newline immediately,
  /// before SwiftUI has a chance to copy its binding back into AppKit's field editor.
  @Test(.timeLimit(.minutes(1)), arguments: [
    "Whatever comes to mind as you read", "Type your answer…",
    "Why this answer? Whatever comes to mind.",
  ], [false, true])
  func typingImmediatelyAfterShiftReturnKeepsTheNewline(
    placeholder: String, repeatNewline: Bool
  ) async throws {
    let card = QuestionCard(
      id: CardID("c"), content: .recall(text: "What does the guard cover?", details: nil),
      restored: nil, role: .check)
    if placeholder != "Whatever comes to mind as you read" { card.reveal() }
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 600, height: 600),
      styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: QuestionCardView(card: card) { _ in })
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer {
      window.contentView = nil
      window.close()
    }
    let field = try await textField(placeholder, in: host)
    try #require(window.makeFirstResponder(field))
    try await waitUntil("the field editor to take focus") {
      field.currentEditor() === window.firstResponder && field.currentEditor() != nil
    }
    for character in "First" { send(String(character), keyCode: 0, modifiers: [], to: window) }
    let editor = try #require(field.currentEditor() as? NSTextView)
    try await waitUntil("the initial text and caret") {
      field.stringValue == "First" && editor.string == "First" &&
        editor.selectedRange() == NSRange(location: 5, length: 0)
    }

    send("\r", keyCode: 36, modifiers: .shift, to: window, release: !repeatNewline)
    #expect(editor.string == "First\n")
    #expect(editor.selectedRange() == NSRange(location: 6, length: 0))
    if repeatNewline {
      send("\r", keyCode: 36, modifiers: .shift, to: window, isRepeat: true)
      #expect(editor.string == "First\n\n")
      #expect(editor.selectedRange() == NSRange(location: 7, length: 0))
    }
    send("x", keyCode: 0, modifiers: [], to: window)

    try await settle()
    let expected = repeatNewline ? "First\n\nx" : "First\nx"
    #expect(editor.string == expected)
    #expect(editor.selectedRange() == NSRange(location: expected.utf16.count, length: 0))
    let draft = switch placeholder {
    case "Whatever comes to mind as you read": card.draft.thinkingWhileReading
    case "Type your answer…": card.draft.text
    default: card.draft.thinking
    }
    #expect(draft == expected)
    if placeholder == "Whatever comes to mind as you read" { #expect(card.needsReveal) }
  }

  @Test(.timeLimit(.minutes(1)))
  func changesWhileEditingPreserveTheDraftAndOpenOnlyAWaitingCheck() async throws {
    let shortcuts = try FieldShortcutPreferences()
    defer { shortcuts.clear() }
    let card = QuestionCard(
      id: CardID("rebound"), content: .recall(text: "What is shared?", details: nil),
      restored: nil, role: .check)
    let window = makeWindow()
    var submissions: [CardSubmission] = []
    let host = NSHostingView(rootView: QuestionCardView(card: card, shortcuts: shortcuts.store) {
      submissions.append($0)
    })
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer { window.contentView = nil; window.close() }
    let editor = try await focus(try await readingField(in: host), in: window)
    try await type("First", into: window)
    try #require(editor.string == "First")

    let open = ShortcutChord("j", command: true)
    let newline = ShortcutChord("j", command: true, shift: true)
    try #require(shortcuts.store.assign(open, to: .openCheck) == nil)
    try #require(shortcuts.store.assign(newline, to: .newline) == nil)
    send("\r", keyCode: 36, modifiers: [], to: window)
    send("\r", keyCode: 36, modifiers: .shift, to: window)
    send("\u{3}", keyCode: 76, modifiers: .numericPad, to: window)
    send("x", keyCode: 7, modifiers: [], to: window)
    #expect(editor.string == "Firstx")
    #expect(card.needsReveal)
    try await waitUntil("the immediate edit to reach the draft") {
      card.draft.thinkingWhileReading == "Firstx"
    }

    // The new line break replaces the native selection and supports repeat. The next
    // character goes at the new caret even without another trip through the run loop.
    let replacing = NSRange(location: 1, length: 2)
    editor.setSelectedRange(replacing)
    try await settle() // Let the host synchronize the deliberately installed programmatic selection.
    try #require(editor.selectedRange() == replacing)
    send("J", keyCode: 38, modifiers: [.command, .shift], to: window)
    #expect(editor.string == "F\nstx")
    #expect(editor.selectedRange() == NSRange(location: 2, length: 0))
    send("J", keyCode: 38, modifiers: [.command, .shift], to: window, isRepeat: true)
    send("y", keyCode: 16, modifiers: [], to: window)
    #expect(editor.string == "F\n\nystx")
    #expect(editor.selectedRange() == NSRange(location: 4, length: 0))
    try await waitUntil("the rebound newline and edits to reach the draft") {
      card.draft.thinkingWhileReading == "F\n\nystx"
    }
    #expect(card.needsReveal, "extra Shift must not match the custom Open shortcut")

    send("j", keyCode: 38, modifiers: .command, to: window, isRepeat: true)
    #expect(card.needsReveal)
    send("j", keyCode: 38, modifiers: .command, to: window)
    try await waitUntil("the changed shortcut to open the check") { !card.needsReveal }
    try #require(editor === window.firstResponder)

    // The reading field stays mounted, but after reveal it is not an answer field.
    card.draft.text = "A ready answer"
    try #require(card.canSubmit)
    send("j", keyCode: 38, modifiers: .command, to: window)
    send("\r", keyCode: 36, modifiers: [], to: window)
    send("z", keyCode: 6, modifiers: [], to: window)
    try await waitUntil("plain editing in the open reading field") {
      card.draft.thinkingWhileReading == "F\n\nyzstx"
    }
    #expect(submissions.isEmpty)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [
    "Type your answer…", "Why this answer? Whatever comes to mind.",
  ])
  func answerShortcutCanBeReboundAndClearedWhileEditing(placeholder: String) async throws {
    let shortcuts = try FieldShortcutPreferences()
    defer { shortcuts.clear() }
    let card = QuestionCard(
      id: CardID("rebound"), content: .recall(text: "What is shared?", details: nil), restored: nil)
    let window = makeWindow()
    var submissions: [CardSubmission] = []
    let host = NSHostingView(rootView: QuestionCardView(card: card, shortcuts: shortcuts.store) {
      submissions.append($0)
    })
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer { window.contentView = nil; window.close() }
    let field = try await textField(placeholder, in: host)
    let editor = try await focus(field, in: window)
    let thinking = placeholder != "Type your answer…"
    if thinking { card.draft.text = "A ready answer" }
    try await type("First", into: window)
    try #require(card.canSubmit)

    let submit = ShortcutChord("j", command: true)
    try #require(shortcuts.store.assign(submit, to: .submitAnswer) == nil)
    send("\r", keyCode: 36, modifiers: [], to: window)
    send("x", keyCode: 7, modifiers: [], to: window)
    #expect(editor.string == "Firstx", "the old Return is neither a submit nor a selection change")
    send("\r", keyCode: 36, modifiers: .option, to: window)
    send("y", keyCode: 16, modifiers: [], to: window)
    #expect(editor.string == "Firstx\ny", "native Option-Return remains an ordinary edit")
    send("j", keyCode: 38, modifiers: .command, to: window, isRepeat: true)
    try await settle()
    #expect(submissions.isEmpty)

    send("j", keyCode: 38, modifiers: .command, to: window)
    try await waitUntil("the changed answer shortcut to submit once") { submissions.count == 1 }
    #expect(submissions == [card.submission()])
    try #require(shortcuts.store.assign(nil, to: .submitAnswer) == nil)
    send("j", keyCode: 38, modifiers: .command, to: window)
    send("\r", keyCode: 36, modifiers: [], to: window)
    send("z", keyCode: 6, modifiers: [], to: window)
    try await settle()
    #expect(submissions.count == 1)
    #expect(editor.string == "Firstx\nyz")

    // Only the primary was cleared; Cmd-Return is a distinct factory slot.
    send("\r", keyCode: 36, modifiers: .command, to: window)
    try await waitUntil("the distinct default alternate to submit") { submissions.count == 2 }
    #expect(submissions.last == card.submission())
  }

  private func makeWindow() -> NSWindow {
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 600, height: 650),
      styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    return window
  }

  private func focus(_ field: NSTextField, in window: NSWindow) async throws -> NSTextView {
    try #require(window.makeFirstResponder(field))
    try await waitUntil("the requested native field editor to take focus") {
      field.currentEditor() === window.firstResponder && field.currentEditor() != nil
    }
    return try #require(field.currentEditor() as? NSTextView)
  }

  /// A composed input's Return belongs to AppKit's input context. Compare real key events
  /// with an ordinary vertical TextField, rather than assuming how an IME commits its text.
  @Test(.timeLimit(.minutes(1)), arguments: ["submit", "newline", "rebound"])
  func shortcutsWithMarkedTextKeepTheNativeInputPath(path: String) async throws {
    let shortcuts = try FieldShortcutPreferences()
    defer { shortcuts.clear() }
    if path == "rebound" {
      try #require(shortcuts.store
        .assign(ShortcutChord("j", command: true), to: .submitAnswer) == nil)
    }
    func outcome(withHandler: Bool) async throws -> (String, NSRange, Bool) {
      var submissions = 0
      let card = QuestionCard(
        id: CardID("ime"), content: .recall(text: "Input", details: nil), restored: nil)
      let input = TextField("IME input", text: Binding(
        get: { card.draft.text }, set: { card.draft.text = $0 }), axis: .vertical)
      let view = withHandler
        ? AnyView(input.lessonFieldShortcuts(
          shortcuts.store,
          context: .answer,
          action: .submitAnswer) {
            submissions += 1
          })
        : AnyView(input)
      let window = NSWindow(
        contentRect: NSRect(x: 0, y: 0, width: 600, height: 200),
        styleMask: [.titled], backing: .buffered, defer: true)
      window.isReleasedWhenClosed = false
      let host = NSHostingView(rootView: view)
      host.frame = window.contentRect(forFrameRect: window.frame)
      window.contentView = host
      defer {
        window.contentView = nil
        window.close()
      }
      let field = try await textField("IME input", in: host)
      try #require(window.makeFirstResponder(field))
      try await waitUntil("IME field focus") {
        field.currentEditor() === window.firstResponder && field.currentEditor() != nil
      }
      let editor = try #require(field.currentEditor() as? NSTextView)
      editor.setMarkedText(
        "かな", selectedRange: NSRange(location: 2, length: 0),
        replacementRange: NSRange(location: NSNotFound, length: 0))
      try #require(editor.hasMarkedText())

      if path == "rebound" {
        send("j", keyCode: 38, modifiers: .command, to: window)
      } else {
        send("\r", keyCode: 36, modifiers: path == "newline" ? .shift : [], to: window)
      }

      #expect(submissions == 0)
      return (editor.string, editor.selectedRange(), editor.hasMarkedText())
    }
    let native = try await outcome(withHandler: false)
    let handled = try await outcome(withHandler: true)
    #expect(handled.0 == native.0)
    #expect(handled.1 == native.1)
    #expect(handled.2 == native.2)
  }

  /// Upstream's Other is an option row with an inline single-line input, always shown, where
  /// typing selects the row and every Enter, with or without Shift, submits (LearnHarness
  /// `components/question-dock.tsx` 669–735, the Other `PathInput`).
  @Test(
    .timeLimit(.minutes(1)),
    arguments: [[], .shift, .command, .control] as [NSEvent.ModifierFlags]
  )
  func typingInTheInlineOtherFieldSelectsItAndReturnSubmits(modifiers: NSEvent
    .ModifierFlags) async throws {
    let card = QuestionCard(
      id: CardID("a"), content: .ask(
        text: "Which would you use?", details: nil,
        options: [.init(value: "lock", markdown: "A lock", description: nil)],
        multiSelect: false),
      restored: nil)
    card.toggle("lock")
    var submissions: [CardSubmission] = []
    let fixture = ChoiceTestHost(card) { submissions.append($0) }
    defer { fixture.close() }
    try await fixture.load()
    let web = try #require(fixture.web)
    try #require(fixture.window.makeFirstResponder(web))
    let hit = try await fixture.run("""
    const editor = document.querySelector('#other-answer');
    const box = editor.getBoundingClientRect();
    editor.focus();
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === editor;
    """) as? Bool
    #expect(hit == true, "the inline field receives its own hits, not the surrounding row")
    try await type("Mine", into: fixture.window)
    try await waitUntil("typing selects Other") { card.otherSelected }
    try await key(modifiers, into: fixture.window)
    try await waitUntil("Other Return submits") { submissions.count == 1 }
    #expect(card.draft.other == "Mine", "Return never adds a line to Other")
    #expect(submissions == [.answer(
      values: [], dontKnow: false, text: nil, other: "Mine",
      confidence: nil, thinking: nil, thinkingWhileReading: nil)])
  }

  /// Real WebKit Tab leaves Other for the production native thinking field, in both modes.
  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func tabFromTheInlineOtherFieldGoesToYourThinking(multi: Bool) async throws {
    let card = QuestionCard(
      id: CardID("a"), content: .ask(
        text: "Which would you use?", details: nil,
        options: [.init(value: "lock", markdown: "A lock", description: nil)],
        multiSelect: multi), restored: nil)
    let fixture = ChoiceTestHost(card)
    defer { fixture.close() }
    try await fixture.load()
    let web = try #require(fixture.web)
    let thinking = try await textField("Why this answer? Whatever comes to mind.", in: fixture.host)
    try #require(fixture.window.makeFirstResponder(web))
    _ = try await fixture.run("document.querySelector('#other-answer').focus();")
    try await type("Mine", into: fixture.window)
    send("\t", keyCode: 48, modifiers: [], to: fixture.window)
    try await waitUntil("Tab to focus Your thinking") {
      fixture.window.firstResponder === thinking ||
        ((fixture.window.firstResponder as? NSText)?.delegate as? NSTextField) === thinking
    }
    #expect(card.draft.other == "Mine", "Tab never types into Other")
    send("\u{19}", keyCode: 48, modifiers: .shift, to: fixture.window)
    try await fixture.wait("native field-editor Shift-Tab back to Other") {
      try await fixture.run("return document.activeElement.id;") as? String == "other-answer"
    }
  }

  /// Upstream `components/question-dock.tsx` 44–55 and 849–851: the thinking field has a
  /// persistent "Your thinking" label and is never called optional. Vision's first use on a
  /// machine loads its model, which has taken over a minute.
  @Test(.timeLimit(.minutes(3)), arguments: [NSAppearance.Name.aqua, .darkAqua])
  func thinkingFieldHasAPersistentLabelAndIsNotCalledOptional(
    appearance: NSAppearance.Name
  ) async throws {
    let card = QuestionCard(
      id: CardID("p"), content: .probe(
        text: "Which fails first?", details: nil,
        options: [.init(value: "a", markdown: "A", description: nil)], multiSelect: false),
      restored: nil)
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 600, height: 600),
      styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let host = canvasHost(card, appearance: appearance)
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer {
      window.contentView = nil
      window.close()
    }

    let field = try await textField("Why this answer? Whatever comes to mind.", in: host)
    card.draft.thinking = "Because"
    host.layoutSubtreeIfNeeded()
    #expect(field.stringValue == "Because")
    let texts = try await visibleTexts(in: host)
    #expect(texts.contains("Your thinking"), "the label stays once the field has text: \(texts)")
    #expect(!texts.contains { $0.localizedCaseInsensitiveContains("optional") })
  }

  /// Upstream `components/question-dock.tsx` 849–851 and 876: the typed answer keeps a
  /// persistent "Your answer" label once the learner has written, as "Your thinking" does,
  /// and its placeholder is "Type your answer…".
  @Test(.timeLimit(.minutes(3)), arguments: [
    CardContent.recall(text: "What does the guard cover?", details: nil),
    CardContent.ask(text: "What would you try?", details: nil, options: [], multiSelect: false),
  ], [NSAppearance.Name.aqua, .darkAqua])
  func typedAnswerFieldHasAPersistentLabel(content: CardContent,
                                           appearance: NSAppearance.Name) async throws {
    let card = QuestionCard(id: CardID("r"), content: content, restored: nil)
    let host = canvasHost(card, appearance: appearance)
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 600, height: 600),
                          styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer { window.contentView = nil; window.close() }

    let field = try await textField("Type your answer…", in: host)
    card.draft.text = "The read"
    host.layoutSubtreeIfNeeded()
    #expect(field.stringValue == "The read")
    let texts = try await visibleTexts(in: host)
    #expect(texts.contains("Your answer"), "the label stays once the field has text: \(texts)")
  }

  /// DESIGN.md Typography: field labels ("Your thinking", "Your answer", "Thinking while
  /// reading") use the 14 pt label rung rather than the 13 pt control default. Compared by
  /// SwiftUI's own layout size against same-run 13 and 14 pt references.
  @Test(arguments: ["Your thinking", "Your answer", "Thinking while reading"])
  func fieldLabelsUseTheLabelRung(label: String) {
    func size(_ view: some View) -> CGSize {
      NSHostingView(rootView: view).fittingSize
    }
    let rendered = size(FieldLabel(LocalizedStringKey(label)))
    let label14 = size(Text(label).font(.system(size: 14)))
    let label13 = size(Text(label).font(.system(size: 13)))
    #expect(label13 != label14, "references must differ")
    #expect(rendered == label14, "\(label): \(rendered); 14 pt \(label14), 13 pt \(label13)")
  }

  /// Upstream `components/question-dock.tsx` 905–911: teaching invites depth with a taller
  /// thinking field; probing stays one line.
  @Test(.timeLimit(.minutes(1)))
  func teachingQuestionsGetATallerThinkingField() async throws {
    func height(_ role: CardRole) async throws -> CGFloat {
      let card = QuestionCard(
        id: CardID("p"), content: .probe(
          text: "Which fails first?", details: nil,
          options: [.init(value: "a", markdown: "A", description: nil)], multiSelect: false),
        restored: nil, role: role)
      let host = NSHostingView(rootView: QuestionCardView(card: card) { _ in })
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 600, height: 800),
                            styleMask: [.titled], backing: .buffered, defer: true)
      window.isReleasedWhenClosed = false
      host.frame = window.contentRect(forFrameRect: window.frame)
      window.contentView = host
      defer { window.contentView = nil; window.close() }
      return try await textField("Why this answer? Whatever comes to mind.", in: host).frame.height
    }
    let probing = try await height(.none)
    let teaching = try await height(.predict)
    #expect(teaching > probing * 2, "teaching \(teaching) vs probing \(probing)")
  }

  /// The card as a session shows it: on the reading canvas (`SessionView`'s
  /// `textBackgroundColor`) with a fixed appearance. A bare host captures transparent, where
  /// Vision misses the secondary labels in Light, and inheriting the system appearance let the
  /// Mac's automatic Light/Dark switch flip the result.
  private func canvasHost(_ card: QuestionCard,
                          appearance: NSAppearance.Name) -> NSHostingView<AnyView> {
    let host = NSHostingView(rootView: AnyView(
      QuestionCardView(card: card) { _ in }.background(Color(nsColor: .textBackgroundColor))))
    host.appearance = NSAppearance(named: appearance)
    return host
  }

  /// The text drawn in `host`, read back with Vision from an offscreen render: what a learner
  /// would see, without showing the window.
  private func visibleTexts(in host: NSView) async throws -> [String] {
    host.layoutSubtreeIfNeeded()
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    let image = try #require(bitmap.cgImage)
    return try await recognizeText(in: image).compactMap { $0.topCandidates(1).first?.string }
  }

  private func readingField(in host: NSView) async throws -> NSTextField {
    try await textField("Whatever comes to mind as you read", in: host)
  }

  private func waitUntil(
    _ description: String, sourceLocation: SourceLocation = #_sourceLocation,
    condition: () -> Bool
  ) async throws {
    let deadline = ContinuousClock.now + .seconds(5)
    while ContinuousClock.now < deadline {
      if condition() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    try #require(
      condition(),
      "Timed out waiting for \(description)",
      sourceLocation: sourceLocation
    )
  }

  private func textField(_ placeholder: String, in host: NSView) async throws -> NSTextField {
    func visit(_ view: NSView) -> [NSTextField] {
      ((view as? NSTextField).map { [$0] } ?? []) + view.subviews.flatMap(visit)
    }
    func diagnostics() -> String {
      visit(host).map {
        "placeholder=\(String(describing: $0.placeholderString)), enabled=\($0.isEnabled), opacity=\(effectiveOpacity($0))"
      }.joined(separator: "; ")
    }
    let started = ContinuousClock.now
    var loggedOldDeadline = false
    var ready: NSTextField?
    try await waitForQuestionCondition("Native field \(placeholder)", diagnostics: diagnostics) {
      host.layoutSubtreeIfNeeded()
      CATransaction.flush()
      ready = visit(host).first {
        $0.placeholderString == placeholder && $0.isEnabled && effectiveOpacity($0) > 0.999
      }
      // Observe the old setup deadline without failing early or relaxing the predicate.
      if !loggedOldDeadline, started.duration(to: .now) >= .seconds(5) {
        loggedOldDeadline = true
        print(
          "READING_FIELD_SETUP_CHECKPOINT elapsed=\(started.duration(to: .now)); \(diagnostics())")
      }
      return ready != nil
    }
    return try #require(ready)
  }

  /// A native field may not own a layer; SwiftUI applies arrival on a hosting ancestor.
  private func effectiveOpacity(_ view: NSView) -> Float {
    guard !view.isHiddenOrHasHiddenAncestor else { return 0 }
    var ancestor: NSView? = view
    while let current = ancestor, current.layer == nil { ancestor = current.superview }
    guard let first = ancestor?.layer else { return 0 }
    var value: Float = 1
    var layer: CALayer? = first
    while let current = layer {
      value *= (current.presentation() ?? current).opacity
      layer = current.superlayer
    }
    return value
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
    _ characters: String, keyCode: UInt16, modifiers: NSEvent.ModifierFlags,
    to window: NSWindow, isRepeat: Bool = false, release: Bool = true
  ) {
    for type in release ? [NSEvent.EventType.keyDown, .keyUp] : [.keyDown] {
      let event = NSEvent.keyEvent(
        with: type, location: .zero, modifierFlags: modifiers, timestamp: 0,
        windowNumber: window.windowNumber, context: nil, characters: characters,
        charactersIgnoringModifiers: characters, isARepeat: type == .keyDown && isRepeat,
        keyCode: keyCode)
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

@MainActor
private struct FieldShortcutPreferences {
  let suite = "learning-harness-field-shortcuts-\(UUID().uuidString)"
  let defaults: UserDefaults
  let store: ShortcutStore

  init() throws {
    defaults = try #require(UserDefaults(suiteName: suite))
    store = ShortcutStore(defaults: defaults)
  }

  func clear() { defaults.removePersistentDomain(forName: suite) }
}
