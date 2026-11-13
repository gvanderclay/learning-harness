import Connection
import Testing

@testable import Session

struct SessionStateTests {
  let id = SessionID(String(repeating: "a", count: 32))
  let turn = TurnID("turn")
  let question = QuestionPresentation.recall(id: QuestionID("q"), text: "Recall", details: nil)

  @Test func labIdentityComesFromReplacementSnapshots() {
    var state = SessionState()
    #expect(state.lab == nil)
    state.apply(.restored(.init(
      id: id, lab: "cache-stampede", revision: 0, history: [], phase: .probe, continuation: nil
    )))
    #expect(state.lab == "cache-stampede")
    state.apply(.restored(.init(
      id: id, lab: "another-lab", revision: 1, history: [], phase: .probe, continuation: nil
    )))
    #expect(state.lab == "another-lab")
  }

  @Test func neutralSnapshotReplacesLabAndSavedOpeningTitleWithoutChangingLifecycle() {
    var state = SessionState()
    state.apply(.restored(.init(
      id: id, lab: "old-lab", revision: 0, history: [], phase: .probe, continuation: nil
    )))
    state.apply(.started(turn))
    state.apply(.restored(.init(
      id: SessionID("learning_" + id.value), revision: 1, history: [],
      phase: .probe, continuation: nil, title: "Saved learner opening"
    )))
    #expect(state.lab == nil)
    #expect(state.title == "Saved learner opening")
    #expect(state.isRunning, "Snapshot must not replace lifecycle authority.")
    state.apply(.restored(.init(
      id: id, lab: "cache", revision: 2, history: [], phase: .probe, continuation: nil
    )))
    #expect(state.title == nil, "A snapshot without a title must not keep the previous one.")
  }

  @Test func snapshotsReplaceAndOnlyLifecycleSetsRunning() {
    var state = SessionState()
    state.apply(.started(turn))
    state.apply(
      .saved(revision: 1, item: .text(id: "old", author: .tutor, text: "Old", failed: false))
    )
    state.apply(
      .restored(
        .init(
          id: id, revision: 2,
          history: [.question(id: QuestionID("q"), content: question, answer: nil, reveal: nil)],
          phase: .probe, continuation: turn
        )
      )
    )
    #expect(state.history.map(\.id) == ["q"])
    #expect(state.isRunning)
    #expect(state.initialized == false)
    state.apply(.failed(message: "lost"))
    #expect(state.isRunning)
    state.apply(.ended(revision: 2, continuation: turn))
    #expect(state.isRunning == false)
    #expect(state.continuation == turn)
  }

  @Test func dedupAndRevealsSurviveRepeatedEvents() {
    var state = SessionState()
    let answered = ConversationItem.question(
      id: QuestionID("q"), content: question,
      answer: .recall(text: "answer", thinking: nil), reveal: .recall(committedAnswer: "commitment")
    )
    state.apply(.saved(revision: 2, item: answered))
    state.apply(.saved(revision: 2, item: answered))
    state.apply(.question(question))
    state.apply(
      .saved(revision: 1, item: .text(id: "stale", author: .tutor, text: "", failed: false))
    )
    #expect(state.history == [answered])
    state.apply(
      .restored(
        .init(id: id, revision: 3, history: [answered, answered], phase: .probe, continuation: nil)
      )
    )
    #expect(state.history == [answered])
  }

  @Test func restoreDeduplicatesInOrderAndRebuildsTheIndexForTheNextSnapshot() {
    var state = SessionState()
    let first = ConversationItem.text(id: "a", author: .tutor, text: "First", failed: false)
    let other = ConversationItem.text(id: "b", author: .tutor, text: "Other", failed: false)
    let replacement = ConversationItem.text(id: "a", author: .tutor, text: "Last", failed: false)
    state.apply(.restored(.init(id: id, revision: 1, history: [first, other, replacement],
                                phase: .probe, continuation: nil)))
    #expect(state.history == [replacement, other], "Last value wins in the original position")
    state.apply(.restored(.init(id: id, revision: 2, history: [other],
                                phase: .probe, continuation: nil)))
    state.apply(.saved(revision: 3, item: replacement))
    state.apply(.saved(revision: 4, item: first))
    #expect(state.history == [other, first], "No index from the previous snapshot survives")
  }

  @Test func progressIsEphemeralAndTurnScoped() {
    var state = SessionState()
    state.apply(.started(turn))
    state.apply(.progress(turn: turn, message: "m", text: "one", replace: false))
    state.apply(.progress(turn: turn, message: "m", text: " two", replace: false))
    #expect(state.progress == "one two")
    state.apply(.progress(turn: TurnID("other"), message: "m", text: "wrong", replace: true))
    #expect(state.progress == "one two")
    state.apply(.progress(turn: turn, message: "m", text: "replacement", replace: true))
    #expect(state.progress == "replacement")
    state.apply(
      .saved(revision: 2, item: .text(id: "m", author: .tutor, text: "final", failed: false))
    )
    #expect(state.progress.isEmpty)
    state.apply(.writingQuestion(occurrence: "q", name: "probe"))
    #expect(state.writingQuestion)
    state.apply(.ended(revision: 3, continuation: nil))
    #expect(state.writingQuestion == false)
  }
}
