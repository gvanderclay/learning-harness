import Connection
import Observation
import Questions
import Testing

@testable import Session

@MainActor
struct SessionReadingProjectionTests {
  private let session = SessionID("reading-projection")
  private let map = LearningMap(
    version: 1, nodes: [.init(id: "one", title: "First"), .init(id: "two", title: "Second")],
    edges: [.init(from: "one", to: "two")]
  )

  @Test func assemblesPositionDisclosuresProgressAndCachedPendingWithoutWrites() async throws {
    let question = QuestionPresentation.recall(id: QuestionID("check"), text: "Check", details: nil)
    let model = try await open([
      .handoff(id: "assessment", assessment: .init(
        strands: [.init(name: "S", assessment: "Evidence")], forLearner: "- Start here"
      )),
      .plan(id: "old", map: map), .plan(id: "latest", map: map),
      .question(id: question.id, content: question, answer: nil, reveal: nil,
                tag: .init(nodeID: "two", kind: .check)),
    ])
    defer { model.close() }
    let card = try #require(reading(model).pending)
    card.draft.text = "Draft"
    card.reveal()
    model.setDisclosure("saved:assessment", expanded: true)
    model.setDisclosure("saved:old", expanded: true)
    model.apply(.started(TurnID("t")))
    model.apply(.progress(turn: TurnID("t"), message: "saved:reply:1",
                          text: "Partial", replace: false))
    let statusChanges = model.savedStatusChanges
    let (changes, sink) = AsyncStream<Void>.makeStream()
    withObservationTracking {
      _ = model.entries
      _ = card.result
      _ = card.draft
      _ = card.explanationExpanded
      _ = model.expandedDisclosures
    } onChange: { sink.yield(()) }

    let first = reading(model)
    let second = reading(model)
    sink.finish()
    var writes = 0
    for await _ in changes { writes += 1 }
    #expect(writes == 0)
    #expect(first.sections == second.sections)
    #expect(first.pending === card)
    #expect(second.pending === card)
    #expect(card.draft.text == "Draft")
    #expect(card.needsReveal == false)
    #expect(model.hasOpenQuestion)
    #expect(model.savedStatusChanges == statusChanges)
    #expect(first.sections.map(\.id) == [
      "saved:assessment", "saved:old", "saved:latest", "saved:saved:reply:1",
    ])
    #expect(first.sections[0].expanded)
    #expect(first.sections[0].blocks.last?.kind == .disclosure)
    #expect(first.sections[1].expanded)
    #expect(first.sections[1].blocks.first == .init(.label, "Earlier map"))
    #expect(first.sections[2].expanded == false)
    #expect(first.sections[2].blocks[1].text.contains("class n1 current"))
    #expect(first.sections[2].blocks.last == .init(.label, "You are here: Second"))
    #expect(first.sections[3].blocks == [.init(.markdown, "Partial")])
    #expect(first.sections[3].streaming)
  }

  @Test(arguments: [Optional<String>.none, "saved:raw", "raw:colon", "new:reply"])
  func progressIDsMatchRawEntriesExactly(message: String?) {
    let entries: [SessionModel.Entry] = [
      .init(id: "saved:raw", content: .text(author: .learner, markdown: "Literal", failed: false)),
      .init(id: "raw:colon", content: .interruptedTool("Stopped")),
    ]
    let content = SessionReadingContent(
      entries: entries,
      progress: "Delta",
      progressMessage: message
    )
    let expected = message == "new:reply" ? "saved:new:reply" : "progress"
    #expect(content.sections.map(\.id) == ["saved:saved:raw", "saved:raw:colon", expected])
    #expect(content.sections.last?.streaming == true)
    #expect(content.sections[0].blocks == [.init(.plain, "Literal")])
  }

  @Test func logicalDisclosureTargetsKeepExactIDsAndDoNotRequireRenderedDisclosures() async throws {
    let recall = QuestionPresentation.recall(
      id: QuestionID("saved:q:1"),
      text: "Recall",
      details: nil
    )
    let ask = QuestionPresentation.ask(
      id: QuestionID("ask"), text: "Decision", details: nil, choices: [], multiSelect: false
    )
    let skipped = QuestionPresentation.recall(id: QuestionID("skip"), text: "Skip", details: nil)
    let pending = QuestionPresentation.recall(
      id: QuestionID("pending"),
      text: "Pending",
      details: nil
    )
    let model = try await open([
      .handoff(id: "plain-assessment", assessment: .init(strands: [], forLearner: nil)),
      .plan(id: "latest", map: map),
      .labMaterial(id: "material", material: .init(lab: "lab", source: .read, text: "# Spec")),
      .sourceRead(id: "saved:source:1", source: .init(tool: .read, target: "/a", text: "A")),
      .sourceRead(id: "group-member", source: .init(tool: .pdf, target: "/b.pdf", text: "B")),
      .question(id: recall.id, content: recall,
                answer: .recall(text: "A", thinking: nil), reveal: .recall(committedAnswer: "Key")),
      .question(id: ask.id, content: ask,
                answer: .ask(values: [], text: "Yes", other: nil, thinking: nil), reveal: nil),
      .question(id: skipped.id, content: skipped, answer: .skipped, reveal: nil),
      .question(id: pending.id, content: pending, answer: nil, reveal: nil),
      .text(id: "text", author: .tutor, text: "Prose", failed: false),
      .interruptedTool(id: "tool", name: "read", text: "Stopped"),
    ])
    defer { model.close() }
    let cards = model.entries.compactMap { entry -> QuestionCard? in
      if case .question(let card) = entry.content { return card }
      return nil
    }
    for id in ["saved:plain-assessment", "saved:latest", "saved:material",
               "saved:saved:source:1", "saved:group-member", "saved:saved:q:1",
               "saved:ask", "saved:skip", "saved:pending", "saved:text", "saved:tool"] {
      model.setDisclosure(id, expanded: true)
    }
    #expect(model.expandedDisclosures == [
      "plain-assessment", "latest", "material", "saved:source:1", "group-member",
    ])
    #expect(cards.map(\.explanationExpanded) == [true, true, true, false])
    let projected = reading(model)
    #expect(projected.sections.map(\.id) == [
      "saved:plain-assessment", "saved:latest", "saved:material", "saved:saved:source:1",
      "saved:saved:q:1", "saved:ask", "saved:skip", "saved:text", "saved:tool",
    ])
    #expect(projected.sections[0].expanded, "logical legacy assessment is accepted")
    #expect(projected.sections[1].expanded == false, "latest map still renders without disclosure")
    #expect(projected.sections[3].expanded)
    #expect(projected.sections[3].blocks.first?
      .text == "Looked through your files · 2 steps")
    #expect(projected.sections[3].blocks.last?.children.map(\.kind) == [.output, .output])
    // Near matches must not strip prefixes, normalize colons or route an unsupported entry.
    for id in ["saved:source:1", "saved:q:1", "saved:saved:saved:q:1", "missing", "progress"] {
      model.setDisclosure(id, expanded: false)
    }
    #expect(cards.map(\.explanationExpanded) == [true, true, true, false])
    #expect(reading(model).sections == projected.sections)
    model.setDisclosure("saved:saved:q:1", expanded: false)
    model.setDisclosure("saved:saved:source:1", expanded: false)
    #expect(cards[0].explanationExpanded == false)
    #expect(model.expandedDisclosures.contains("saved:source:1") == false)
    #expect(model.expandedDisclosures.contains("group-member"))
    #expect(reading(model).sections[3].expanded == false)
  }

  @Test func disclosureStoresAndQueuedDraftsSurviveSwitchAndReopenButNotAnotherWindow(
  ) async throws {
    let question = QuestionPresentation.recall(id: QuestionID("q"), text: "Q", details: nil)
    let queued = QuestionPresentation.recall(id: QuestionID("queued"), text: "Queued", details: nil)
    let history: [ConversationItem] = [
      .plan(id: "old", map: map), .plan(id: "latest", map: map),
      .question(id: question.id, content: question,
                answer: .recall(text: "A", thinking: nil), reveal: .recall(committedAnswer: "Key")),
      .question(id: queued.id, content: queued, answer: nil, reveal: nil),
    ]
    let model = try await open(history)
    defer { model.close() }
    let original = try #require(model.entries.compactMap { entry -> QuestionCard? in
      if case .question(let card) = entry.content { return card }
      return nil
    }.first)
    let draftCard = try #require(reading(model).pending)
    draftCard.draft.text = "Keep queued draft"
    model.setDisclosure("saved:old", expanded: true)
    model.setDisclosure("saved:q", expanded: true)
    try await model.open(SessionID("other-session"))
    #expect(model.expandedDisclosures.isEmpty)
    #expect(reading(model).sections[0].expanded == false)
    guard case .question(let other) = model.entries[2].content else {
      Issue.record("Expected another session's card")
      return
    }
    #expect(other !== original)
    #expect(other.explanationExpanded == false)
    try await model.open(session)
    #expect(model.expandedDisclosures == ["old"])
    #expect(reading(model).sections[0].expanded)
    #expect(reading(model).sections[2].expanded)
    #expect(reading(model).pending === draftCard)
    #expect(draftCard.draft.text == "Keep queued draft")
    model.close()
    try await model.open(session)
    #expect(reading(model).sections[2].expanded)
    let window = try await open(history)
    defer { window.close() }
    #expect(window.expandedDisclosures.isEmpty)
    #expect(reading(window).sections[2].expanded == false)
  }

  @Test func pendingEligibilityAgreesThroughSubmittingQueuedStaleAndAuthoritativeResults(
  ) async throws {
    let first = QuestionPresentation.recall(id: QuestionID("first"), text: "First", details: nil)
    let queued = QuestionPresentation.recall(id: QuestionID("queued"), text: "Queued", details: nil)
    let backend = RecoveryBackend()
    await backend.configure(history: [
      .question(id: first.id, content: first, answer: nil, reveal: nil),
      .question(id: queued.id, content: queued, answer: nil, reveal: nil),
    ])
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(session)
    let card = try #require(reading(model).pending)
    card.markSubmitting()
    #expect(reading(model).pending === card)
    #expect(model.hasOpenQuestion)
    #expect(reading(model).sections.isEmpty)
    await #expect(throws: ConnectionFailure.self) { try await model.answer(
      CardID("queued"),
      draft: .skip
    ) }
    let stale = QuestionCard(id: card.id, content: card.content, restored: nil)
    await #expect(throws: ConnectionFailure.self) { try await model.answer(stale, draft: .skip) }
    #expect(await backend.posts.isEmpty)
    // Reopening an unresolved submitting card does not advance to its queued sibling.
    try await model.open(session)
    #expect(reading(model).pending === card)
    #expect(card.submissionPending)
    try await model.answer(card, draft: .skip)
    #expect(card.result == .skipped)
    #expect(reading(model).pending?.id == CardID("queued"))
    #expect(model.hasOpenQuestion)
    #expect(reading(model).sections.count == 1)
    await #expect(throws: ConnectionFailure.self) { try await model.answer(card, draft: .skip) }
    try await model.answer(CardID("queued"), draft: .skip)
    #expect(reading(model).pending == nil)
    #expect(model.hasOpenQuestion == false)
    #expect(reading(model).sections.count == 2)
    #expect(await backend.posts.count == 2)
  }

  @Test func acceptedAnswerWithoutSavedResultStillOwnsTheNativePendingSlot() async throws {
    let question = QuestionPresentation.recall(id: QuestionID("q"), text: "Q", details: nil)
    let history = [ConversationItem.question(
      id: question.id, content: question, answer: nil, reveal: nil
    )]
    let model = SessionModel(transport: .init(
      watch: { session in
        AsyncThrowingStream { sink in
          sink.yield(.restored(.init(
            id: session, revision: 0, history: history, phase: .probe, continuation: nil
          )))
          sink.yield(.ended(revision: 0, continuation: nil))
        }
      },
      submit: { _, command, _ in Acceptance(command: command, revision: 1) },
      abort: { _ in }
    ))
    defer { model.close() }
    try await model.open(session)
    let card = try #require(reading(model).pending)
    try await model.answer(card, draft: .skip)
    #expect(model.hasPendingCommand == false)
    #expect(card.submissionPending)
    #expect(card.result == nil)
    #expect(reading(model).pending === card)
    #expect(reading(model).sections.isEmpty)
    #expect(model.hasOpenQuestion)
  }

  @Test func everyNonSourceEntryBreaksAdjacentSourceGroupingIncludingPendingCards() {
    let pending = QuestionCard(
      id: CardID("q"), content: .recall(text: "Q", details: nil), restored: nil
    )
    let source = SourceRead(tool: .read, target: "/notes", text: "Literal **output**")
    let entries: [SessionModel.Entry] = [
      .init(id: "a", content: .sourceRead(source)),
      .init(id: "q", content: .question(pending)),
      .init(id: "b", content: .sourceRead(source)),
      .init(id: "tool", content: .interruptedTool("Stopped")),
      .init(id: "c", content: .sourceRead(source)),
    ]
    let content = SessionReadingContent(entries: entries, progress: "")
    #expect(content.sections.map(\.id) == ["saved:a", "saved:b", "saved:tool", "saved:c"])
    #expect(content.pending === pending)
    for section in content.sections where section.id != "saved:tool" {
      #expect(section.blocks.first?.text == "Looked through your files · 1 step")
      #expect(section.blocks.last?.children == [.init(.output, "Literal **output**", children: [
        .init(.label, "Read notes")
      ])])
    }
  }

  @Test func modelProjectionKeepsQueuedSiblingDraftAcrossSessionSwitch() async throws {
    let first = QuestionPresentation.recall(id: QuestionID("first"), text: "First", details: nil)
    let second = QuestionPresentation.recall(id: QuestionID("second"), text: "Second", details: nil)
    let model = try await open([
      .question(id: first.id, content: first, answer: nil, reveal: nil),
      .question(id: second.id, content: second, answer: nil, reveal: nil),
    ])
    defer { model.close() }
    let pending = try #require(model.reading.pending)
    guard case .question(let queued) = model.entries[1].content else {
      Issue.record("Expected queued sibling")
      return
    }
    queued.draft.text = "A queued draft"
    try await model.open(SessionID("other-session"))
    try await model.open(session)
    #expect(model.reading.pending === pending)
    #expect(queued.draft.text == "A queued draft")
    guard case .question(let restored) = model.entries[1].content else {
      Issue.record("Expected restored sibling")
      return
    }
    #expect(restored === queued)
    model.apply(.saved(revision: 1, item: .question(
      id: first.id, content: first, answer: .skipped, reveal: nil
    )))
    #expect(model.reading.pending === queued)
    #expect(queued.draft.text == "A queued draft")
    #expect(model.hasOpenQuestion)
  }

  private func reading(_ model: SessionModel) -> SessionReadingContent {
    model.reading
  }

  private func open(_ history: [ConversationItem]) async throws -> SessionModel {
    let model = SessionModel(transport: .init(
      watch: { session in
        AsyncThrowingStream { sink in
          sink.yield(.restored(.init(
            id: session, revision: 0, history: history, phase: .teach, continuation: nil
          )))
          sink.yield(.ended(revision: 0, continuation: nil))
        }
      },
      submit: { _, _, _ in throw ConnectionFailure.invalidResponse }, abort: { _ in }
    ))
    try await model.open(session)
    return model
  }
}
