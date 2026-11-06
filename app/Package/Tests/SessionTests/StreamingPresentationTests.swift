import Connection
import Observation
import Questions
import Testing

@testable import Session

@MainActor
struct StreamingPresentationTests {
  private let id = SessionID(String(repeating: "a", count: 32))
  private let turn = TurnID("streaming-turn")

  @Test func streamingToSavedKeepsIdentityAndTutorLabel() async throws {
    let model = try await open(history: [
      .text(id: "earlier", author: .learner, text: "Explain this", failed: false)
    ])
    defer { model.close() }
    let prose = "A queue separates the producer from the consumer."
    model.apply(.started(turn))
    model.apply(.progress(turn: turn, message: "reply", text: prose, replace: false))

    let streaming = reading(model).sections
    let section = try #require(streaming.last)
    #expect(section.id == "saved:reply")
    #expect(section.blocks == [.init(.label, "Tutor"), .init(.markdown, prose)])
    #expect(model.progressMessage == "reply")
    #expect(section.streaming)

    model.apply(.saved(
      revision: 1, item: .text(id: "reply", author: .tutor, text: prose, failed: false)
    ))
    #expect(model.progress.isEmpty)
    #expect(model.progressMessage == nil)
    let saved = reading(model).sections
    #expect(saved.map(\.id) == streaming.map(\.id))
    #expect(saved.map(\.blocks) == streaming.map(\.blocks))
    #expect(saved.last?.streaming == false)
    model.apply(.ended(revision: 1, continuation: nil))
    #expect(reading(model).sections == saved)
  }

  @Test func savedPartialAndProgressCoexistWithoutDuplicateIDs() async throws {
    let model = try await open(history: [
      .text(id: "reply", author: .tutor, text: "Saved partial", failed: true)
    ])
    defer { model.close() }
    let saved = reading(model).sections
    model.apply(.started(turn))
    model.apply(.progress(turn: turn, message: "reply", text: "New partial", replace: true))

    let streaming = reading(model).sections
    #expect(streaming.map(\.id) == ["saved:reply", "progress"])
    #expect(Array(streaming.prefix(1)) == saved)
    #expect(streaming.last?.blocks == [
      .init(.label, "Tutor"), .init(.markdown, "New partial"),
    ])

    model.apply(.saved(
      revision: 1, item: .text(id: "reply", author: .tutor, text: "Complete", failed: false)
    ))
    let complete = reading(model).sections
    #expect(complete.map(\.id) == ["saved:reply"])
    #expect(complete.first?.blocks == [.init(.label, "Tutor"), .init(.markdown, "Complete")])
    #expect(model.entries.count == 1)
    #expect(model.progressMessage == nil)
  }

  @Test func missingMessageIdentityUsesAnIsolatedFallback() {
    let entries = [
      SessionModel.Entry(
        id: "progress", content: .text(author: .learner, markdown: "Saved", failed: false)
      )
    ]
    let reading = SessionReadingContent(entries: entries, progress: "Transient")
    #expect(reading.sections.map(\.id) == ["saved:progress", "progress"])
    #expect(reading.sections.last?.blocks == [
      .init(.label, "Tutor"), .init(.markdown, "Transient"),
    ])
    #expect(SessionReadingContent(entries: entries, progress: "").sections.count == 1)
  }

  @Test func unrelatedSavesDoNotConsumeProgressAndFinalFailureKeepsItsLabel() async throws {
    let model = try await open()
    defer { model.close() }
    model.apply(.started(turn))
    model.apply(.progress(turn: turn, message: "reply", text: "Unfinished", replace: false))
    model.apply(.saved(
      revision: 1, item: .text(id: "other", author: .tutor, text: "Earlier", failed: false)
    ))
    #expect(model.progress == "Unfinished")
    #expect(model.progressMessage == "reply")
    #expect(reading(model).sections.map(\.id) == ["saved:other", "saved:reply"])

    model.apply(.saved(
      revision: 2, item: .text(id: "reply", author: .tutor, text: "Unfinished", failed: true)
    ))
    #expect(reading(model).sections.last?.id == "saved:reply")
    #expect(reading(model).sections.last?.blocks == [
      .init(.label, "Tutor"), .init(.markdown, "Unfinished"), .init(.label, "Incomplete reply"),
    ])
    #expect(model.progress.isEmpty)
  }

  @Test func deltasAndQuestionWritingDoNotReprojectSavedEntriesOrRestoreCards() async throws {
    let question = QuestionPresentation.recall(
      id: QuestionID("pending"), text: "Recall", details: nil
    )
    let model = try await open(history: [
      .text(id: "earlier", author: .tutor, text: "Saved prose", failed: false),
      .question(id: question.id, content: question, answer: nil, reveal: nil),
    ])
    defer { model.close() }
    model.apply(.started(turn))
    let before = reading(model)
    let card = try #require(before.pending)
    card.draft.text = "Window draft"
    card.explanationExpanded = true
    let entryIDs = model.entries.map(\.id)

    // Detect writes as well as value equality: remapping the same history would otherwise
    // look unchanged while still publishing entries and restoring every card on every delta.
    let (changes, sink) = AsyncStream<Void>.makeStream()
    withObservationTracking {
      _ = model.entries
      _ = card.result
    } onChange: {
      sink.yield(())
    }
    for chunk in ["First", " second", " third"] {
      model.apply(.progress(turn: turn, message: "reply", text: chunk, replace: false))
    }
    model.apply(.progress(
      turn: TurnID("stale"), message: "stale-reply", text: "Ignored", replace: true
    ))
    model.apply(.writingQuestion(occurrence: "next", name: "quiz"))
    #expect(model.writingQuestion)
    sink.finish()
    var changeCount = 0
    for await _ in changes { changeCount += 1 }
    #expect(changeCount == 0)
    #expect(model.entries.map(\.id) == entryIDs)
    #expect(Array(reading(model).sections.prefix(before.sections.count)) == before.sections)
    #expect(reading(model).pending === card)
    #expect(card.draft.text == "Window draft")
    #expect(card.explanationExpanded)
    #expect(model.progress == "First second third")
    #expect(model.progressMessage == "reply")

    // Authoritative history updates must still rebuild/restore the card.
    model.apply(.saved(revision: 1, item: .question(
      id: question.id, content: question, answer: .skipped, reveal: nil
    )))
    #expect(card.result == .skipped)
    #expect(reading(model).pending == nil)
    #expect(model.progress == "First second third")
  }

  @Test func progressIdentityFollowsReplacementAndLifecycle() {
    var state = SessionState()
    state.apply(.started(turn))
    state.apply(.progress(turn: turn, message: "first", text: "First", replace: false))
    state.apply(.progress(turn: turn, message: "second", text: "Second", replace: false))
    #expect(state.progressMessage == "second")
    #expect(state.progress == "Second")
    state.apply(.progress(turn: turn, message: "second", text: "Replacement", replace: true))
    #expect(state.progressMessage == "second")
    #expect(state.progress == "Replacement")
    state.apply(.ended(revision: 0, continuation: nil))
    #expect(state.progressMessage == nil)
    #expect(state.progress.isEmpty)

    state.apply(.started(turn))
    state.apply(.progress(turn: turn, message: "third", text: "Third", replace: false))
    state.apply(.restored(.init(
      id: id, revision: 1, history: [], phase: .probe, continuation: nil
    )))
    #expect(state.progressMessage == nil)
    #expect(state.progress.isEmpty)
  }

  private func reading(_ model: SessionModel) -> SessionReadingContent {
    SessionReadingContent(
      entries: model.entries, progress: model.progress, progressMessage: model.progressMessage
    )
  }

  private func open(history: [ConversationItem] = []) async throws -> SessionModel {
    let transport = SessionTransport(
      watch: { session in
        AsyncThrowingStream { sink in
          sink.yield(.restored(.init(
            id: session, revision: 0, history: history, phase: .probe, continuation: nil
          )))
          sink.yield(.ended(revision: 0, continuation: nil))
        }
      },
      submit: { _, _, _ in throw ConnectionFailure.invalidResponse },
      abort: { _ in }
    )
    let model = SessionModel(transport: transport)
    try await model.open(id)
    return model
  }
}
