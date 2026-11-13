import Connection
import Testing

@testable import Session

@MainActor
struct WorkingStatusTests {
  private let turn = TurnID("turn")

  private func model() -> SessionModel {
    let model = SessionModel(transport: .init(
      watch: { _ in AsyncThrowingStream { $0.finish() } },
      submit: { _, _, _ in throw ConnectionFailure.invalidResponse },
      abort: { _ in }
    ))
    model.apply(.started(turn))
    return model
  }

  private func status(_ model: SessionModel) -> String? {
    SessionView.status(model, connectingShown: false)
  }

  @Test func statusesUseOnlyLiveReadCallsAndNonblankStreamingText() {
    let model = model()
    #expect(status(model) == "Working…")
    model.apply(.progress(turn: turn, message: "m", text: " \n ", replace: false))
    #expect(status(model) == "Working…")
    model.apply(.progress(turn: TurnID("stale"), message: "m", text: "Old text", replace: false))
    #expect(status(model) == "Working…")
    model.apply(.writingQuestion(occurrence: "read", name: "read"))
    #expect(status(model) == "Reading your files…")
    model.apply(.progress(turn: turn, message: "m", text: "Next step", replace: false))
    #expect(model.readingSources == false)
    #expect(status(model) == "Writing the next step…")
    model.apply(.writingQuestion(occurrence: "tool", name: "probe_prepare"))
    #expect(status(model) == "Working…")
    model.apply(.writingQuestion(occurrence: "q", name: "quiz"))
    #expect(status(model) == "Writing a question…")
  }

  @Test(arguments: [
    ("web_search", SourceRead.Tool.webSearch, "Searching the web…"),
    ("web_fetch", .webFetch, "Reading a web page…"),
    ("read", .read, "Reading your files…"),
    ("pdf", .pdf, "Reading your files…"),
  ])
  func sourceWorkNamesTheLiveToolAndFinishesOnlyOnce(
    name: String, tool: SourceRead.Tool, line: String
  ) {
    let model = model()
    model.apply(.writingQuestion(occurrence: "first", name: name))
    model.apply(.writingQuestion(occurrence: "second", name: name))
    #expect(status(model) == line)
    let first = ConversationItem.sourceRead(
      id: "first", source: .init(tool: tool, target: "https://example.com", text: "Text")
    )
    model.apply(.saved(revision: 1, item: first))
    model.apply(.saved(revision: 1, item: first))
    #expect(status(model) == line)
    model.apply(.saved(revision: 2, item: .interruptedTool(
      id: "second", name: name, text: "Stopped"
    )))
    #expect(status(model) == "Working…")
    model.apply(.ended(revision: 2, continuation: nil))
    model.apply(.writingQuestion(occurrence: "stale", name: name))
    #expect(model.readingSources == false)
  }

  @Test func mixedActiveReadsFallBackToRemainingWork() {
    let model = model()
    model.apply(.writingQuestion(occurrence: "file", name: "read"))
    model.apply(.writingQuestion(occurrence: "search", name: "web_search"))
    #expect(status(model) == "Searching the web…")
    model.apply(.writingQuestion(occurrence: "fetch", name: "web_fetch"))
    #expect(status(model) == "Reading a web page…")
    model.apply(.saved(revision: 1, item: .sourceRead(
      id: "fetch", source: .init(tool: .webFetch, target: "https://example.com", text: "Page")
    )))
    #expect(status(model) == "Searching the web…")
    model.apply(.saved(revision: 2, item: .sourceRead(
      id: "search", source: .init(tool: .webSearch, target: "query", text: "[]")
    )))
    #expect(status(model) == "Reading your files…")
    model.apply(.progress(turn: turn, message: "reply", text: "Found it.", replace: false))
    #expect(status(model) == "Writing the next step…")
  }

  @Test(arguments: ["web_search", "web_fetch"])
  func missingFailedToolCompletionCannotBeClearedLocally(name: String) {
    let model = model()
    model.apply(.writingQuestion(occurrence: "failed", name: name))
    // Ordinary failed web/read results have no wire delivery. This is a characterization
    // of F7, not a fix: SessionState cannot observe that result before another update.
    model.apply(.writingQuestion(occurrence: "file", name: "read"))
    #expect(status(model) == (name == "web_fetch" ? "Reading a web page…" : "Searching the web…"))
    model.apply(.progress(turn: turn, message: "next", text: "Continuing", replace: false))
    #expect(status(model) == "Writing the next step…")
  }

  @Test func finishedOrFailedTextIsNotStreamingProgress() {
    let model = model()
    model.apply(.progress(turn: turn, message: "m", text: "Prose", replace: false))
    #expect(status(model) == "Writing the next step…")
    model.apply(.saved(revision: 1, item: .text(
      id: "m", author: .tutor, text: "Prose", failed: false
    )))
    #expect(status(model) == "Working…")
    model.apply(.progress(turn: turn, message: "next", text: "Partial", replace: false))
    model.apply(.failed(message: "Stopped"))
    #expect(status(model) == "Working…")
    #expect(
      model.progress == "Partial",
      "Partial prose stays readable, but is no longer live work."
    )
  }

  @Test func parallelReadsFinishByKindAndRepeatedDeliveriesDoNotFinishAnotherRead() {
    let model = model()
    model.apply(.writingQuestion(occurrence: "a", name: "read"))
    model.apply(.writingQuestion(occurrence: "a", name: "read"))
    model.apply(.writingQuestion(occurrence: "b", name: "read"))
    model.apply(.writingQuestion(occurrence: "c", name: "pdf"))
    let first = ConversationItem.sourceRead(
      id: "a", source: .init(tool: .read, target: "/a", text: "Text")
    )
    model.apply(.saved(revision: 1, item: first))
    model.apply(.saved(revision: 1, item: first))
    model.apply(.saved(revision: 2, item: .sourceRead(
      id: "c", source: .init(tool: .pdf, target: "/c.pdf", text: "Page")
    )))
    #expect(status(model) == "Reading your files…")
    model.apply(.saved(revision: 3, item: .sourceRead(
      id: "b", source: .init(tool: .read, target: "/b", text: "Text")
    )))
    #expect(status(model) == "Working…")
  }

  @Test(arguments: ["ls", "find", "grep", "probe_prepare", "unknown"])
  func nonreadToolsClearAReadWithAMissingDelivery(name: String) {
    let model = model()
    model.apply(.writingQuestion(occurrence: "a", name: "pdf"))
    model.apply(.writingQuestion(occurrence: "other", name: name))
    #expect(status(model) == "Working…")
  }

  @Test(arguments: ["read", "pdf", "web_search", "web_fetch"])
  func lifecycleErrorsAndReopenClearMissingDeliveries(name: String) {
    let model = model()
    let clearers: [SessionUpdate] = [
      .ended(revision: 0, continuation: nil),
      .ended(revision: 0, continuation: turn, recovery: .aborted(turn)),
      .ended(revision: 0, continuation: turn, recovery: .interrupted(turn)),
      .failed(message: "Failed"),
      .connectionInterrupted(message: "Lost connection"),
      .started(TurnID("next")),
      .restored(.init(
        id: SessionID("saved"), revision: 1,
        history: [.sourceRead(id: "old", source: .init(tool: .read, target: "/a", text: "Old"))],
        phase: .teach, continuation: nil
      ))
    ]
    for update in clearers {
      model.apply(.started(turn))
      model.apply(.writingQuestion(occurrence: "missing", name: name))
      #expect(model.readingSources)
      model.apply(update)
      #expect(model.readingSources == false)
      #expect(status(model) != "Reading your files…")
    }
    model.close()
    #expect(status(model) != "Reading your files…")
  }

  @Test func abortAndCloseClearAnActiveReadBeforeAnyLifecycleReply() async throws {
    let (stream, sink) = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
    let model = SessionModel(transport: .init(
      watch: { _ in stream },
      submit: { _, _, _ in throw ConnectionFailure.invalidResponse },
      abort: { _ in }
    ))
    defer { model.close(); sink.finish() }
    let id = SessionID("saved")
    sink.yield(.restored(.init(
      id: id, revision: 0, history: [], phase: .teach, continuation: nil
    )))
    sink.yield(.started(turn))
    try await model.open(id)
    model.apply(.writingQuestion(occurrence: "a", name: "pdf"))
    #expect(status(model) == "Reading your files…")
    try await model.abort()
    #expect(model.isRunning)
    #expect(status(model) == "Working…")
    model.apply(.writingQuestion(occurrence: "b", name: "read"))
    model.close()
    #expect(model.readingSources == false)
  }

  @Test func savedHistoryAndInterruptedDeliveriesNeverLeaveReadingStatus() {
    let model = model()
    model.apply(.saved(revision: 1, item: .sourceRead(
      id: "old", source: .init(tool: .read, target: "/a", text: "Old")
    )))
    #expect(status(model) == "Working…")
    model.apply(.writingQuestion(occurrence: "a", name: "read"))
    model.apply(.saved(revision: 2, item: .interruptedTool(
      id: "interrupted", name: "read", text: "Stopped"
    )))
    #expect(status(model) == "Working…")
    model.apply(.ended(revision: 2, continuation: nil))
    model.apply(.writingQuestion(occurrence: "stale", name: "pdf"))
    #expect(model.readingSources == false)
  }
}
