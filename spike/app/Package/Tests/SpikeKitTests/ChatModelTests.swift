import Foundation
import HTTPTypes
import OpenAPIRuntime
import SpikeAPI
import Synchronization
import Testing

@testable import SpikeKit

/// Returns a canned SSE body for the events operation, 202 for sends and a graded result for answers.
private struct ScriptedTransport: ClientTransport {
  let sse: String
  var answers = Recorder()

  func send(
    _ request: HTTPRequest,
    body: HTTPBody?,
    baseURL: URL,
    operationID: String
  ) async throws -> (HTTPResponse, HTTPBody?) {
    guard request.headerFields[.authorization] == "Bearer t0k" else {
      return (HTTPResponse(status: .unauthorized), nil)
    }
    if operationID == "streamEvents" {
      var response = HTTPResponse(status: .ok)
      response.headerFields[.contentType] = "text/event-stream"
      // Split into odd-sized chunks so events straddle chunk boundaries.
      let bytes = Array(sse.utf8)
      let chunks: [HTTPBody.ByteChunk] = stride(from: 0, to: bytes.count, by: 7).map { start in
        bytes[start..<min(start + 7, bytes.count)]
      }
      let (stream, continuation) = AsyncStream<HTTPBody.ByteChunk>.makeStream()
      for chunk in chunks { continuation.yield(chunk) }
      continuation.finish()
      return (response, HTTPBody(stream, length: .unknown))
    }
    if operationID == "answerQuestion" {
      let sent = try await String(collecting: body ?? HTTPBody(), upTo: 10_000)
      answers.append("\(request.path ?? "") \(sent)")
      var response = HTTPResponse(status: .ok)
      response.headerFields[.contentType] = "application/json"
      return (
        response,
        HTTPBody(#"{"correct":true,"correctValues":["many"],"explanation":"Each miss queries."}"#)
      )
    }
    var response = HTTPResponse(status: .accepted)
    response.headerFields[.contentType] = "application/json"
    return (response, HTTPBody(#"{"accepted":true}"#))
  }
}

private func frame(_ json: String) -> String {
  "event: x\ndata: \(json)\n\n"
}

@MainActor
@Test func decodesStreamedTextDeltasThroughTheGeneratedClient() async throws {
  let sse =
    ": connected\n\n"
      + frame(#"{"type":"text_delta","delta":"Hel"}"#)
      + frame(#"{"type":"text_delta","delta":"lo, "}"#)
      + frame(#"{"type":"text_delta","delta":"learner."}"#)
      + frame(#"{"type":"message_end","text":"Hello, learner."}"#)
      + frame(#"{"type":"agent_end"}"#)
  let client = Client(
    serverURL: URL(string: "http://127.0.0.1:1")!,
    transport: ScriptedTransport(sse: sse),
    middlewares: [BearerAuth(token: "t0k")]
  )
  let model = ChatModel(client: client)
  model.draft = "hi"
  await model.send()
  await model.listen()

  #expect(model.entries.map(\.text) == ["hi", "Hello, learner."])
  #expect(model.deltaCount == 3)
  #expect(model.isStreaming == false)
  #expect(model.status == "Stream closed")
}

@Test func configFromEnvironment() {
  #expect(BackendConfig.fromEnvironment([:]) == nil)
  let config = BackendConfig.fromEnvironment([
    "LH_TOKEN": "abc", "LH_BASE_URL": "http://127.0.0.1:9",
  ])
  #expect(config?.token == "abc")
  #expect(config?.baseURL.absoluteString == "http://127.0.0.1:9")
}

/// Collects request bodies across the transport's concurrent calls.
private final class Recorder: Sendable {
  private let items = Mutex<[String]>([])
  func append(_ item: String) { items.withLock { $0.append(item) } }
  var all: [String] { items.withLock { $0 } }
}

private let questionJSON =
  #"{"type":"question","toolCallId":"quiz-1","questionType":"check","question":"How many queries?","#
    + #""multiSelect":false,"options":[{"label":"One","value":"one"},{"label":"Many","value":"many"}]}"#

@MainActor
@Test func showsAQuizCardAndSendsTheAnswer() async throws {
  let sse =
    frame(#"{"type":"text_delta","delta":"Teach."}"#)
      + frame(questionJSON)
      + frame(#"{"type":"agent_end"}"#)
      // A reconnect re-sends the open question; it must not add a second card.
      + frame(questionJSON)
  let transport = ScriptedTransport(sse: sse)
  let client = Client(
    serverURL: URL(string: "http://127.0.0.1:1")!,
    transport: transport,
    middlewares: [BearerAuth(token: "t0k")]
  )
  let model = ChatModel(client: client, sessionId: "s1")
  await model.listen()

  #expect(model.entries.map(\.role) == [.agent, .quiz])
  let card = try #require(model.entries.last?.quiz)
  #expect(card.revealed == false)
  #expect(card.isPrediction == false)
  #expect(model.hasOpenQuiz)
  #expect(model.lastTurnAskedQuestion)

  // Sending is refused while the card is open.
  model.draft = "hi"
  await model.send()
  #expect(model.entries.count == 2)

  #expect(card.canSubmit == false)
  card.toggle("many")
  card.confidenceIndex = 4
  card.thinking = "  every miss  "
  #expect(card.request.confidence == 90)
  card.chooseDontKnow()
  #expect(card.request.confidence == nil)
  #expect(card.request.values.isEmpty)
  card.toggle("many")
  #expect(card.dontKnow == false)

  await model.submit(card)
  #expect(card.result?.correct == true)
  #expect(card.result?.explanation == "Each miss queries.")
  #expect(model.hasOpenQuiz == false)
  let sent = try #require(transport.answers.all.first)
  #expect(sent.hasPrefix("/sessions/s1/questions/quiz-1/answer "))
  let body = try JSONDecoder().decode(
    Components.Schemas.AnswerRequest.self,
    from: Data(sent.split(separator: " ", maxSplits: 1)[1].utf8)
  )
  #expect(body.values == ["many"])
  #expect(body.confidence == 90)
  #expect(body.dontKnow == false)
  #expect(body.thinking == "every miss")
}

/// Serves the given SSE bodies in turn and holds every answer response until `release()`.
private struct GatedTransport: ClientTransport {
  let streams: [String]
  let calls = Recorder()
  let gate: AsyncStream<Void>
  let opener: AsyncStream<Void>.Continuation

  init(streams: [String]) {
    self.streams = streams
    (gate, opener) = AsyncStream<Void>.makeStream()
  }

  func release() { opener.yield() }

  func send(
    _ request: HTTPRequest,
    body: HTTPBody?,
    baseURL: URL,
    operationID: String
  ) async throws -> (HTTPResponse, HTTPBody?) {
    if operationID == "streamEvents" {
      let index = calls.all.count
      calls.append("stream")
      var response = HTTPResponse(status: .ok)
      response.headerFields[.contentType] = "text/event-stream"
      return (response, HTTPBody(streams[index]))
    }
    for await _ in gate { break }
    var response = HTTPResponse(status: .ok)
    response.headerFields[.contentType] = "application/json"
    return (
      response,
      HTTPBody(#"{"correct":false,"correctValues":["many"],"explanation":"Each miss queries."}"#)
    )
  }
}

@MainActor
private func waitUntilSubmitting(_ card: QuizCard) async {
  while !card.isSubmitting { await Task.yield() }
}

@MainActor
@Test func answerControlsFreezeWhileSubmitting() async throws {
  let transport = GatedTransport(streams: [frame(questionJSON) + frame(#"{"type":"agent_end"}"#)])
  let model = ChatModel(
    client: Client(serverURL: URL(string: "http://127.0.0.1:1")!, transport: transport),
    sessionId: "s1"
  )
  await model.listen()
  let card = try #require(model.entries.last?.quiz)
  card.toggle("one")
  card.confidenceIndex = 1
  card.thinking = "first"

  let submitting = Task { await model.submit(card) }
  await waitUntilSubmitting(card)
  card.toggle("many")
  card.chooseDontKnow()
  card.confidenceIndex = 5
  card.thinking = "changed"
  #expect(card.selected == ["one"])
  #expect(card.dontKnow == false)
  #expect(card.confidence == 30)
  #expect(card.thinking == "first")
  #expect(card.canSubmit == false)

  transport.release()
  await submitting.value
  #expect(card.result?.correct == false)
  card.toggle("many")
  card.thinking = "after"
  #expect(card.selected == ["one"])
  #expect(card.thinking == "first")
  #expect(card.whyOpen == false)
}

@MainActor
@Test func turnStateFollowsTheStreamNotTheAnswerResponse() async throws {
  let transport = GatedTransport(streams: [
    frame(questionJSON) + frame(#"{"type":"agent_end"}"#),
    frame(#"{"type":"agent_start"}"#)
      + frame(#"{"type":"text_delta","delta":"Next turn."}"#)
      + frame(#"{"type":"message_end","text":"Next turn."}"#)
      + frame(#"{"type":"agent_end"}"#),
  ])
  let model = ChatModel(
    client: Client(serverURL: URL(string: "http://127.0.0.1:1")!, transport: transport),
    sessionId: "s1"
  )
  await model.listen()
  let card = try #require(model.entries.last?.quiz)
  card.toggle("many")
  let submitting = Task { await model.submit(card) }
  await waitUntilSubmitting(card)
  // The next turn starts and ends before the answer's HTTP response arrives.
  await model.listen()
  #expect(model.isStreaming == false)
  transport.release()
  await submitting.value
  #expect(card.result != nil)
  #expect(model.isStreaming == false)
  #expect(model.entries.map(\.text).last == "Next turn.")
}
