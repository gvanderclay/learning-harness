import AppKit
import SwiftUI
import Testing
import Vision

@testable import Questions

/// Real AppKit key events through an unshown window: no desktop input, no ordered window.
@Suite(.serialized)
@MainActor
struct ReadingFieldKeyTests {
  /// The collapsed disc and revealed question share the reading column's leading edge.
  @Test(.timeLimit(.minutes(3)), arguments: [480.0, 980.0])
  func revealingACheckKeepsItsLeadingEdge(width: Double) async throws {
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
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer {
      window.contentView = nil
      window.close()
    }
    _ = try await readingField(in: host)
    func capture() throws -> (NSBitmapImageRep, [VNRecognizedTextObservation]) {
      host.layoutSubtreeIfNeeded()
      let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: bitmap)
      let request = VNRecognizeTextRequest()
      request.recognitionLevel = .accurate
      try VNImageRequestHandler(cgImage: #require(bitmap.cgImage)).perform([request])
      return (bitmap, request.results ?? [])
    }
    func bounds(_ text: String, in observations: [VNRecognizedTextObservation]) throws -> CGRect {
      try #require(observations.first {
        $0.topCandidates(1).first?.string.contains(text) == true
      }).boundingBox
    }
    let (closed, observations) = try capture()
    let title = try bounds("Check your understanding", in: observations)
    let teaser = try bounds("Which scope", in: observations)
    let y = Int((1 - (title.midY + teaser.midY) / 2) * Double(closed.pixelsHigh))
    let background = try #require(closed.colorAt(x: 0, y: y)?.usingColorSpace(.deviceRGB))
    // Scan across the disc's centre, before any text: this finds its visible leading edge.
    let firstPixel = try #require((0..<Int(title.minX * Double(closed.pixelsWide))).first { x in
      guard let color = closed.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB)
      else { return false }
      return max(abs(color.redComponent - background.redComponent),
                 abs(color.greenComponent - background.greenComponent),
                 abs(color.blueComponent - background.blueComponent)) > 0.03
    })
    let closedLeading = Double(firstPixel) * width / Double(closed.pixelsWide)
    card.reveal()
    try await settle()
    let (_, revealed) = try capture()
    let label = try #require(revealed.first { $0.topCandidates(1).first?.string == "Check" })
    let openLeading = label.boundingBox.minX * width
    #expect(abs(closedLeading - openLeading) < 2,
            "leading edge moved from \(closedLeading) to \(openLeading) pt")
  }

  /// At narrow and full reading widths, Open belongs with its title rather than at the far edge.
  @Test(.timeLimit(.minutes(3)), arguments: [480.0, 980.0])
  func collapsedCheckKeepsOpenBesideItsTitle(width: Double) async throws {
    let card = QuestionCard(
      id: CardID("c"), content: .recall(text: "Which scope does the guard cover?", details: nil),
      restored: nil, role: .check)
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: width, height: 200),
      styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: QuestionCardView(card: card) { _ in }
      .background(Color(nsColor: .textBackgroundColor)))
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer {
      window.contentView = nil
      window.close()
    }
    _ = try await readingField(in: host)
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    try VNImageRequestHandler(cgImage: #require(bitmap.cgImage)).perform([request])
    func bounds(of text: String) throws -> CGRect {
      for observation in request.results ?? [] {
        guard let candidate = observation.topCandidates(1).first,
              let range = candidate.string.range(of: text)
        else { continue }
        let box = try candidate.boundingBox(for: range)
        return try #require(box).boundingBox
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

  /// Upstream's Other is an option row with an inline single-line input, always shown, where
  /// typing selects the row and every Enter, with or without Shift, submits (LearnHarness
  /// `components/question-dock.tsx` 669–735, the Other `PathInput`).
  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func typingInTheInlineOtherFieldSelectsItAndReturnSubmits(shift: Bool) async throws {
    let card = QuestionCard(
      id: CardID("a"), content: .ask(
        text: "Which would you use?", details: nil,
        options: [.init(value: "lock", markdown: "A lock", description: nil)],
        multiSelect: false),
      restored: nil)
    card.toggle("lock")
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

    let field = try await textField("Type your own answer…", in: host)
    // A click inside the row's field reaches the field, not only the radio button.
    let center = field.convert(NSPoint(x: field.bounds.midX, y: field.bounds.midY), to: host)
    let hit = try #require(host.hitTest(host.convert(center, to: host.superview)))
    #expect(hit === field || hit.isDescendant(of: field), "hit \(hit)")
    #expect(window.makeFirstResponder(field))
    try await type("Mine", into: window)
    #expect(card.otherSelected, "typing selects the Other row")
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

  /// Tab from the inline Other field goes to "Your thinking", in radio and checkbox mode alike.
  /// Inside the radio picker the key-view loop otherwise jumps to an earlier option.
  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func tabFromTheInlineOtherFieldGoesToYourThinking(multi: Bool) async throws {
    let card = QuestionCard(
      id: CardID("a"), content: .ask(
        text: "Which would you use?", details: nil,
        options: [.init(value: "lock", markdown: "A lock", description: nil)],
        multiSelect: multi),
      restored: nil)
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 600, height: 500),
      styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: QuestionCardView(card: card) { _ in })
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer {
      window.contentView = nil
      window.close()
    }

    let other = try await textField("Type your own answer…", in: host)
    let thinking = try await textField("Why this answer? Whatever comes to mind.", in: host)
    #expect(window.makeFirstResponder(other))
    try await type("Mine", into: window)
    send("\t", keyCode: 48, modifiers: [], to: window)
    try await settle()
    let responder = window.firstResponder
    let editing = (responder as? NSText)?.delegate as? NSTextField
    #expect(
      responder === thinking || editing === thinking,
      "first responder \(String(describing: responder))"
    )
    #expect(card.draft.other == "Mine", "Tab never types into Other")
  }

  /// Upstream `components/question-dock.tsx` 44–55 and 849–851: the thinking field has a
  /// persistent "Your thinking" label and is never called optional. Vision's first use on a
  /// machine loads its model, which has taken over a minute.
  @Test(.timeLimit(.minutes(3)))
  func thinkingFieldHasAPersistentLabelAndIsNotCalledOptional() async throws {
    let card = QuestionCard(
      id: CardID("p"), content: .probe(
        text: "Which fails first?", details: nil,
        options: [.init(value: "a", markdown: "A", description: nil)], multiSelect: false),
      restored: nil)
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

    let field = try await textField("Why this answer? Whatever comes to mind.", in: host)
    card.draft.thinking = "Because"
    host.layoutSubtreeIfNeeded()
    #expect(field.stringValue == "Because")
    let texts = try visibleTexts(in: host)
    #expect(texts.contains("Your thinking"), "the label stays once the field has text: \(texts)")
    #expect(!texts.contains { $0.localizedCaseInsensitiveContains("optional") })
  }

  /// Upstream `components/question-dock.tsx` 849–851 and 876: the typed answer keeps a
  /// persistent "Your answer" label once the learner has written, as "Your thinking" does,
  /// and its placeholder is "Type your answer…".
  @Test(.timeLimit(.minutes(3)), arguments: [
    CardContent.recall(text: "What does the guard cover?", details: nil),
    CardContent.ask(text: "What would you try?", details: nil, options: [], multiSelect: false),
  ])
  func typedAnswerFieldHasAPersistentLabel(content: CardContent) async throws {
    let card = QuestionCard(id: CardID("r"), content: content, restored: nil)
    let host = NSHostingView(rootView: QuestionCardView(card: card) { _ in })
    host.frame = NSRect(x: 0, y: 0, width: 600, height: 600)

    let field = try await textField("Type your answer…", in: host)
    card.draft.text = "The read"
    host.layoutSubtreeIfNeeded()
    #expect(field.stringValue == "The read")
    let texts = try visibleTexts(in: host)
    #expect(texts.contains("Your answer"), "the label stays once the field has text: \(texts)")
  }

  /// DESIGN.md Typography: field labels use the 14 pt label rung, like the check invitation,
  /// rather than the 13 pt control default. Compared by rendered width against 13 and 14 pt.
  @Test(.timeLimit(.minutes(3)), arguments: [
    ("Your thinking", CardRole.none), ("Your answer", .none), ("Thinking while reading", .check),
  ])
  func fieldLabelsUseTheLabelRung(label: String, role: CardRole) async throws {
    let content: CardContent = label == "Your thinking"
      ? .probe(
        text: "Which fails first?", details: nil,
        options: [.init(value: "a", markdown: "A", description: nil)], multiSelect: false)
      : .recall(text: "What does the guard cover?", details: nil)
    let card = QuestionCard(id: CardID("l"), content: content, restored: nil, role: role)
    let host = NSHostingView(rootView: QuestionCardView(card: card) { _ in })
    host.frame = NSRect(x: 0, y: 0, width: 600, height: 600)
    _ = try await textField(
      role == .check ? "Whatever comes to mind as you read" :
        "Why this answer? Whatever comes to mind.",
      in: host)

    func width(of text: String, in host: NSView) throws -> CGFloat {
      host.layoutSubtreeIfNeeded()
      let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: bitmap)
      let request = VNRecognizeTextRequest()
      request.recognitionLevel = .accurate
      try VNImageRequestHandler(cgImage: #require(bitmap.cgImage)).perform([request])
      let box = try #require((request.results ?? []).first {
        $0.topCandidates(1).first?.string == text
      },
      "no \(text) in \((request.results ?? []).compactMap { $0.topCandidates(1).first?.string })")
      return box.boundingBox.width * host.bounds.width
    }
    func reference(_ size: CGFloat) throws -> CGFloat {
      let view = NSHostingView(rootView: Text(label).font(.system(size: size))
        .foregroundStyle(.secondary).padding(8))
      view.frame = NSRect(x: 0, y: 0, width: 600, height: 120)
      return try width(of: label, in: view)
    }
    let rendered = try width(of: label, in: host)
    let label14 = try reference(14)
    let label13 = try reference(13)
    #expect(abs(rendered - label14) < abs(rendered - label13),
            "\(label): \(rendered) pt; 14 pt \(label14), 13 pt \(label13)")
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
      host.frame = NSRect(x: 0, y: 0, width: 600, height: 800)
      return try await textField("Why this answer? Whatever comes to mind.", in: host).frame.height
    }
    let probing = try await height(.none)
    let teaching = try await height(.predict)
    #expect(teaching > probing * 2, "teaching \(teaching) vs probing \(probing)")
  }

  /// The text drawn in `host`, read back with Vision from an offscreen render: what a learner
  /// would see, without showing the window.
  private func visibleTexts(in host: NSView) throws -> [String] {
    host.layoutSubtreeIfNeeded()
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    let image = try #require(bitmap.cgImage)
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    try VNImageRequestHandler(cgImage: image).perform([request])
    return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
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
