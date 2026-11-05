import Testing

@testable import Questions

@MainActor
struct QuestionSubmissionTests {
  @Test(arguments: [false, true])
  func disappearingCardOnlyCancelsUnresolvedSubmission(answerSaved: Bool) async throws {
    let started = AsyncStream<Void>.makeStream()
    let finish = AsyncStream<Void>.makeStream()
    let submission = QuestionSubmission()
    let card = QuestionCard(id: CardID("q"), content: .recall(text: "Question", details: nil),
                            restored: nil)
    var cancelled = false
    let task = submission.start {
      started.continuation.yield()
      // The command has sent; completion/reconnect remains in flight.
      for await _ in finish.stream { break }
      cancelled = Task.isCancelled
    }
    var iterator = started.stream.makeAsyncIterator()
    _ = await iterator.next()
    if answerSaved { card.restore(.skipped) }
    submission.disappear(result: card.result)
    finish.continuation.yield()
    finish.continuation.finish()
    await task.value
    #expect(cancelled == (answerSaved == false))
    started.continuation.finish()
  }
}
