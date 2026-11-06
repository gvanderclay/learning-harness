import API
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing

@testable import Connection

private actor StubTransport: ClientTransport {
  var requests: [HTTPRequest] = []
  var bodies: [String] = []
  let status: HTTPResponse.Status
  let contentType: String
  let response: String

  init(
    status: HTTPResponse.Status = .ok, contentType: String = "application/json", response: String
  ) {
    self.status = status
    self.contentType = contentType
    self.response = response
  }

  func send(_ request: HTTPRequest, body: HTTPBody?, baseURL: URL, operationID: String) async throws
    -> (HTTPResponse, HTTPBody?)
  {
    requests.append(request)
    if let body { bodies.append(try await String(collecting: body, upTo: 100_000)) }
    return (
      HTTPResponse(status: status, headerFields: [.contentType: contentType]), HTTPBody(response)
    )
  }
}

struct ConnectionTests {
  let id = String(repeating: "a", count: 32)

  @Test func generatedCatalogMapsGoalMechanicsSavedMetadataAndBearer() async throws {
    let scope = String(repeating: "c", count: 64)
    let transport = StubTransport(response: """
    {"config":{"mechanics":"recall","storeId":"\(scope)"},"labs":[{"id":"from-catalog","name":"Real name","goal":"Real Goal","unavailableSessions":2,"sessions":[{"id":"\(id)","mechanics":"choice","phase":"plan","createdAt":10,"updatedAt":20,"revision":4}]}]}
    """)
    let client = Client(serverURL: URL(string: "http://127.0.0.1:1234")!,
                        transport: transport, middlewares: [BearerAuth(token: "secret")])
    let catalog = try await BackendConnection(client: client).catalog()
    #expect(catalog.storeID == scope)
    #expect(catalog.mechanics == .recall)
    let lab = try #require(catalog.labs.first)
    #expect(lab.id == "from-catalog")
    #expect(lab.goal == "Real Goal")
    #expect(lab.unavailableSessions == 2)
    #expect(lab.sessions.first?.mechanics == .choice)
    #expect(lab.sessions.first?.completed == true)
    #expect(lab.sessions.first?.updatedAt == 20)
    #expect(await transport.requests.first?.headerFields[.authorization] == "Bearer secret")
    #expect(await transport.requests.first?.path == "/v1/labs")
  }

  @Test(arguments: [true, false])
  func generatedCheckIsReadOnlyExactPayloadAndAuthenticated(accepted: Bool) async throws {
    let transport = StubTransport(response: "{\"accepted\":\(accepted)}")
    let client = Client(serverURL: URL(string: "http://127.0.0.1:1234")!,
                        transport: transport, middlewares: [BearerAuth(token: "secret")])
    let command = CommandID(UUID())
    let result = try await BackendConnection(client: client).commandAccepted(
      SessionID(id), id: command, action: .message(" Exact opening\n"))
    #expect(result == accepted)
    #expect(await transport.requests.count == 1)
    #expect(await transport.requests.first?.path == "/v1/sessions/\(id)/commands/check")
    #expect(await transport.requests.first?.headerFields[.authorization] == "Bearer secret")
    let body = try #require(await transport.bodies.first)
    let decoded = try JSONDecoder().decode(Components.Schemas.Command.self, from: Data(body.utf8))
    #expect(decoded.id == command.value.uuidString)
    #expect(decoded.action.value1?.text == " Exact opening\n")
  }

  @Test(arguments: ["continue-required", "reply-failed", "reply-aborted"])
  func generatedRecoveryMapsInSnapshotAndAgentEnd(kind: String) throws {
    let wire = """
    {"id":"\(id)","lab":"lab","revision":2,"history":[],"phase":"probe","recovery":{"kind":"\(kind)","turnId":"t"}}
    """
    let snapshot = try WireMapping.snapshot(JSONDecoder().decode(
      Components.Schemas.Snapshot.self, from: Data(wire.utf8)))
    let event = """
    {"type":"agent_end","revision":2,"recovery":{"kind":"\(kind)","turnId":"t"}}
    """
    let update = try WireMapping.update(JSONDecoder().decode(
      Components.Schemas.StreamEvent.self, from: Data(event.utf8)))
    let expected: SessionRecovery
    switch kind {
    case "continue-required": expected = .interrupted(TurnID("t"))
    case "reply-failed": expected = .failed(TurnID("t"))
    default: expected = .aborted(TurnID("t"))
    }
    #expect(snapshot.recovery == expected)
    guard case .ended(_, _, let recovery) = update else {
      Issue.record("Expected lifecycle state")
      return
    }
    #expect(recovery == expected)
  }

  @Test func generatedCommandEncodingAndBearer() async throws {
    let command = CommandID(UUID())
    let transport = StubTransport(
      status: .accepted,
      response: """
      {"id":"\(command.value.uuidString)","revision":4,"turn":null}
      """)
    let client = Client(
      serverURL: URL(string: "http://127.0.0.1:1234")!, transport: transport,
      middlewares: [BearerAuth(token: "secret")])
    let backend = BackendConnection(client: client)
    let accepted = try await backend.submit(
      SessionID(id), id: command,
      action: .answer(
        QuestionID("q"),
        .submit(
          values: ["a"], dontKnow: false, text: nil, other: nil, confidence: 90, thinking: "why",
          thinkingWhileReading: "reading")))
    #expect(accepted.revision == 4)
    #expect(await transport.requests.first?.headerFields[.authorization] == "Bearer secret")
    let body = try #require(await transport.bodies.first)
    let encoded = try JSONDecoder().decode(Components.Schemas.Command.self, from: Data(body.utf8))
    #expect(encoded.id == command.value.uuidString)
    #expect(encoded.action.value2?.answer.value2?.confidence == 90)
    #expect(encoded.action.value2?.answer.value2?.thinkingWhileReading == "reading")
  }

  @Test(arguments: [400, 401, 404, 409, 422, 500, 503])
  func typedFailures(status: Int) async throws {
    let transport = StubTransport(
      status: .init(code: status), response: #"{"code":"invalid","message":"failure"}"#)
    let backend = BackendConnection(
      client: Client(serverURL: URL(string: "http://127.0.0.1:1")!, transport: transport))
    await #expect(throws: ConnectionFailure.self) { _ = try await backend.open(SessionID(id)) }
    await #expect(throws: ConnectionFailure.self) {
      _ = try await backend.commandAccepted(
        SessionID(id),
        id: .init(UUID()),
        action: .message("Exact input"))
    }
  }

  @Test func streamRequiresSnapshotAndReattachesOnlyOnce() async throws {
    let snapshot = """
    {"type":"snapshot","snapshot":{"id":"\(id)","lab":"lab","revision":0,"history":[],"phase":"probe","recovery":{"kind":"none"}}}
    """
    let frames =
      ": keep-alive\n\nevent: snapshot\ndata: \(snapshot)\n\nevent: agent_end\ndata: {\"type\":\"agent_end\",\"revision\":0,\"recovery\":{\"kind\":\"none\"}}\n\n"
    let transport = StubTransport(contentType: "text/event-stream", response: frames)
    let backend = BackendConnection(
      client: Client(serverURL: URL(string: "http://127.0.0.1:1")!, transport: transport))
    var restored = 0
    var ended = 0
    do {
      for try await update in try await backend.watch(SessionID(id)) {
        if case .restored(let snapshot) = update {
          restored += 1
          #expect(snapshot.lab == "lab")
        }
        if case .ended = update { ended += 1 }
      }
      Issue.record("EOF must surface after the single read-only reconnect.")
    } catch is ConnectionFailure {}
    #expect(restored == 2)
    #expect(ended == 2)
    #expect(await transport.requests.count == 2)
    #expect(await transport.requests.allSatisfy { $0.method == .get })
  }

  @Test func invalidFirstEventNeverBecomesHistory() async throws {
    let transport = StubTransport(
      contentType: "text/event-stream",
      response: "data: {\"type\":\"agent_start\",\"turnId\":\"t\"}\n\n")
    let backend = BackendConnection(
      client: Client(serverURL: URL(string: "http://127.0.0.1:1")!, transport: transport))
    var starts = 0
    do {
      for try await update in try await backend.watch(SessionID(id)) {
        if case .started = update { starts += 1 }
      }
      Issue.record("Expected rejection.")
    } catch is ConnectionFailure {}
    #expect(starts == 0)
  }

  @Test func everyGeneratedStreamCaseMaps() throws {
    let events = [
      #"{"type":"agent_start","turnId":"t"}"#,
      #"{"type":"agent_end","revision":1,"recovery":{"kind":"continue-required","turnId":"t"}}"#,
      #"{"type":"error","message":"failed","retryable":true}"#,
      #"{"type":"message_end","revision":1,"item":{"kind":"text","id":"m","author":"tutor","text":"hello","failed":false}}"#,
      #"{"type":"question","question":{"kind":"recall","id":"q","text":"recall"}}"#,
      #"{"type":"teacher_ready","markerId":"h","assessment":{"strands":[{"strand":"s","assessment":"a"}]}}"#,
      #"{"type":"text_delta","turnId":"t","messageId":"m","text":"delta","mode":"replace"}"#,
      #"{"type":"tool_call_start","turnId":"t","occurrence":"q","name":"probe"}"#,
    ]
    for json in events {
      let event = try JSONDecoder().decode(
        Components.Schemas.StreamEvent.self, from: Data(json.utf8))
      _ = try WireMapping.update(event)
    }
    #expect(events.count == 8)
  }

  @Test func questionAnswerRevealBoundary() throws {
    let json =
      #"{"kind":"question","id":"q","question":{"kind":"probe","id":"q","text":"Q","multiSelect":false,"options":[{"label":"A","value":"a"}]},"answer":{"kind":"probe","answeredAt":0,"values":["a"],"dontKnow":false,"confidence":70,"correct":true,"thinking":"why"},"reveal":{"kind":"probe","correctValues":["a"],"explanation":"key"}}"#
    let wire = try JSONDecoder().decode(Components.Schemas.HistoryItem.self, from: Data(json.utf8))
    guard case .question(_, _, let answer, let reveal) = try WireMapping.item(wire) else {
      Issue.record("Expected question")
      return
    }
    #expect(
      answer
        == .probe(values: ["a"], dontKnow: false, confidence: 70, correct: true, thinking: "why")
    )
    #expect(reveal == .probe(correctValues: ["a"], explanation: "key"))
    var leaked = wire
    leaked.value2?.answer = nil
    #expect(throws: ConnectionFailure.self) { _ = try WireMapping.item(leaked) }
  }

  @Test func askRecallSkipAndInterruptedMapping() throws {
    let cases = [
      #"{"kind":"question","id":"a","question":{"kind":"ask","id":"a","text":"Q","multiSelect":true,"options":[]},"answer":{"kind":"ask","answeredAt":0,"values":[],"other":"custom"},"reveal":{"kind":"none"}}"#,
      #"{"kind":"question","id":"r","question":{"kind":"recall","id":"r","text":"Q"},"answer":{"kind":"recall","answeredAt":0,"text":"answer"},"reveal":{"kind":"recall","committedAnswer":"key"}}"#,
      #"{"kind":"question","id":"s","question":{"kind":"recall","id":"s","text":"Q"},"answer":{"kind":"skipped","answeredAt":0},"reveal":{"kind":"none"}}"#,
      #"{"kind":"interrupted-tool","id":"i","name":"tool","text":"interrupted"}"#,
      #"{"kind":"handoff","id":"h","assessment":{"strands":[{"strand":"s","assessment":"a"}]}}"#,
    ]
    let items = try cases.map {
      try WireMapping.item(
        JSONDecoder().decode(Components.Schemas.HistoryItem.self, from: Data($0.utf8)))
    }
    #expect(items.map(\.id) == ["a", "r", "s", "i", "h"])
  }
}
