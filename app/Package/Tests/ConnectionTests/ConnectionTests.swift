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
  let hex = String(repeating: "a", count: 32)
  var id: String { "learning_" + hex }

  @Test(arguments: ["get", "put", "save-key", "remove-key"])
  func generatedModelsSettingsRoutesPreserveInheritanceAndSendSecretsOnlyOnKeyPUT(
    action: String
  ) async throws {
    let response = """
    {"choices":{"tutor":{"provider":"openai","id":"tutor","thinking":"medium"},"reading":{"provider":"mistral","id":"vision","thinking":"high"}},"defaults":{"tutor":{"provider":"openai","id":"tutor","thinking":"medium"}},"providers":[{"id":"openai","name":"ChatGPT","available":true,"billing":"plan"},{"id":"mistral","name":"Mistral","available":false,"reason":"No API key saved.","billing":"per-use"}],"models":[{"provider":"mistral","id":"vision","name":"Vision","image":true,"thinking":["off","high"],"defaultThinking":"high","recommended":true,"price":{"input":1.5,"output":7.5}}]}
    """
    let transport = StubTransport(response: response)
    let client = Client(serverURL: URL(string: "http://127.0.0.1:1234")!,
                        transport: transport, middlewares: [BearerAuth(token: "private-bearer")])
    let connection = BackendConnection(client: client)
    let key = "synthetic-private-mistral-key"
    let state: ModelsSettings
    switch action {
    case "get": state = try await connection.modelsSettings()
    case "put":
      state = try await connection.setModelsSettings(.init(
        tutor: .init(provider: "openai", id: "tutor", thinking: "medium"),
        reading: .init(provider: "mistral", id: "vision", thinking: "high")))
    case "save-key": state = try await connection.setMistralKey(key)
    default: state = try await connection.removeMistralKey()
    }
    #expect(state.choices.checker == nil)
    #expect(state.choices.reading?.provider == "mistral")
    #expect(state.choices.reading?.thinking == "high")
    #expect(state.defaults.reading == nil)
    #expect(state.providers.first?.billing == .plan)
    #expect(state.providers.last?.billing == .perUse)
    #expect(state.models.first?.defaultThinking == "high")
    #expect(state.models.first?.recommended == true)
    #expect(state.models.first?.price == .init(input: 1.5, output: 7.5))
    #expect(state.models.first?.image == true)
    #expect(state.models.first?.thinking == ["off", "high"])
    #expect(state.providers.last?.reason == "No API key saved.")
    #expect(String(describing: state).contains(key) == false)
    let request = try #require(await transport.requests.first)
    #expect(request.headerFields[.authorization] == "Bearer private-bearer")
    let keyRoute = action == "save-key" || action == "remove-key"
    #expect(request.path == "/v1/settings/models" + (keyRoute ? "/mistral-key" : ""))
    #expect(request.method
      .rawValue == (action == "get" ? "GET" : action == "remove-key" ? "DELETE" : "PUT"))
    let bodies = await transport.bodies
    if action == "save-key" {
      let body = try #require(bodies.first)
      let object = try #require(JSONSerialization
        .jsonObject(with: Data(body.utf8)) as? [String: String])
      #expect(object == ["key": key])
    } else if action == "put" {
      let body = try #require(bodies.first)
      let choices = try JSONDecoder().decode(
        Components.Schemas.ModelChoices.self,
        from: Data(body.utf8))
      #expect(choices.checker == nil)
      #expect(choices.tutor.id == "tutor")
      #expect(choices.reading?.id == "vision")
      #expect(body.contains(key) == false)
    } else {
      #expect(bodies.isEmpty)
    }
  }

  @Test(arguments: [false, true])
  func generatedModelCatalogRefreshSendsOnlyForceAndDecodesPartialFailure(force: Bool) async throws {
    let transport = StubTransport(response: """
    {"providers":[{"provider":"openai","status":"updated","added":2},{"provider":"mistral","status":"failed","added":0}]}
    """)
    let client = Client(serverURL: URL(string: "http://127.0.0.1:1234")!,
                        transport: transport, middlewares: [BearerAuth(token: "private-bearer")])
    let result = try await BackendConnection(client: client).refreshModelCatalog(force: force)
    #expect(result.providers == [
      .init(id: "openai", status: .updated, added: 2),
      .init(id: "mistral", status: .failed, added: 0)
    ])
    let request = try #require(await transport.requests.first)
    #expect(request.headerFields[.authorization] == "Bearer private-bearer")
    #expect(request.path == "/v1/settings/models/refresh")
    #expect(request.method == .post)
    let body = try #require(await transport.bodies.first)
    let payload = try JSONDecoder().decode([String: Bool].self, from: Data(body.utf8))
    #expect(payload == ["force": force])
  }

  @Test func generatedCatalogMapsGoalMechanicsSavedMetadataAndBearer() async throws {
    let scope = String(repeating: "c", count: 64)
    let transport = StubTransport(response: """
    {"config":{"mechanics":"recall","storeId":"\(scope)"},"learningSessions":[],"unavailableLearningSessions":0,"labs":[{"id":"from-catalog","name":"Real name","goal":"Real Goal"}]}
    """)
    let client = Client(serverURL: URL(string: "http://127.0.0.1:1234")!,
                        transport: transport, middlewares: [BearerAuth(token: "secret")])
    let catalog = try await BackendConnection(client: client).catalog()
    #expect(catalog.storeID == scope)
    #expect(catalog.mechanics == .recall)
    let lab = try #require(catalog.labs.first)
    #expect(lab.id == "from-catalog")
    #expect(lab.name == "Real name")
    #expect(lab.goal == "Real Goal")
    #expect(await transport.requests.first?.headerFields[.authorization] == "Bearer secret")
    #expect(await transport.requests.first?.path == "/v1/labs")
  }

  @Test func learningIdentityHasExactTaggedDomainAndUntaggedIDsAreInvalid() throws {
    let createID = try #require(UUID(uuidString: "12345678-1234-4567-89AB-123456789ABC"))
    #expect(try SessionID.forLearningCreation(createID: createID).value ==
      "learning_47b14f888da87d77aca36b2368b8247f")
    #expect(SessionID(id).isValid)
    for invalid in ["", hex, "learning_", id + "0", "learning_" + hex.uppercased(),
                    "other_" + hex, "../" + hex, "learning_" + String(repeating: "g", count: 32)] {
      #expect(SessionID(invalid).isValid == false)
    }
  }

  @Test(arguments: [true, false])
  func generatedLearningCreateUsesDedicatedEndpointAndExactIdentity(recall: Bool) async throws {
    let createID = UUID()
    let expected = try SessionID.forLearningCreation(createID: createID)
    let transport = StubTransport(status: .created, response: "{\"id\":\"\(expected.value)\"}")
    let client = Client(serverURL: URL(string: "http://127.0.0.1:1234")!,
                        transport: transport, middlewares: [BearerAuth(token: "secret")])
    let created = try await BackendConnection(client: client)
      .createLearning(recall: recall, createID: createID)
    #expect(created == expected)
    #expect(await transport.requests.count == 1)
    #expect(await transport.requests.first?.path == "/v1/learning-sessions")
    #expect(await transport.requests.first?.headerFields[.authorization] == "Bearer secret")
    let body = try #require(await transport.bodies.first)
    let encoded = try JSONDecoder().decode(Components.Schemas.CreateLearningSession.self,
                                           from: Data(body.utf8))
    #expect(encoded.createId == createID.uuidString)
    #expect((encoded.mechanics.value2 != nil) == recall)
    let object = try #require(JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any])
    #expect(object["lab"] == nil)
  }

  @Test func generatedLearningCatalogMapsWaitingStatus() async throws {
    let scope = String(repeating: "c", count: 64)
    func row(_ suffix: String, _ waiting: String?) -> String {
      let field = waiting.map { ",\"waiting\":\"\($0)\"" } ?? ""
      return """
      {"id":"learning_\(String(repeating: suffix, count: 32))","mechanics":"recall","phase":"plan","createdAt":1,"updatedAt":2,"revision":3,"title":"Goal"\(field)}
      """
    }
    let response = """
    {"config":{"mechanics":"choice","storeId":"\(scope)"},"labs":[],"unavailableLearningSessions":0,"learningSessions":[\(row("a", "answer")),\(row("b", "reply")),\(row("c", "retry")),\(row("d", nil))]}
    """
    let client = Client(serverURL: URL(string: "http://127.0.0.1:1234")!,
                        transport: StubTransport(response: response))
    let catalog = try await BackendConnection(client: client).catalog()
    #expect(catalog.learningSessions.map { $0.waiting?.rawValue } == [
      "answer",
      "reply",
      "retry",
      nil
    ])
  }

  @Test func generatedLearningCatalogAndLablessSnapshotMapSavedTitleWithoutInventingLab(
  ) async throws {
    let learningID = id
    let scope = String(repeating: "c", count: 64)
    let response = """
    {"config":{"mechanics":"choice","storeId":"\(scope)"},"labs":[],"unavailableLearningSessions":2,"learningSessions":[{"id":"\(learningID)","mechanics":"recall","phase":"plan","createdAt":1,"updatedAt":2,"revision":3,"title":"My saved goal"}]}
    """
    let transport = StubTransport(response: response)
    let client = Client(serverURL: URL(string: "http://127.0.0.1:1234")!, transport: transport)
    let catalog = try await BackendConnection(client: client).catalog()
    #expect(catalog.labs.isEmpty)
    #expect(catalog.unavailableLearningSessions == 2)
    let saved = try #require(catalog.learningSessions.first)
    #expect(saved.id == SessionID(learningID))
    #expect(saved.title == "My saved goal")
    #expect(saved.mechanics == .recall)
    #expect(saved.revision == 3)
    let snapshotJSON = """
    {"id":"\(learningID)","title":"My saved goal","revision":3,"history":[],"phase":"probe","continuation":"teacher","recovery":{"kind":"none"}}
    """
    let snapshotTransport = StubTransport(response: snapshotJSON)
    let snapshotClient = Client(serverURL: URL(string: "http://127.0.0.1:1234")!,
                                transport: snapshotTransport)
    let snapshot = try await BackendConnection(client: snapshotClient).open(saved.id)
    #expect(snapshot.lab == nil)
    #expect(snapshot.title == saved.title)
    #expect(await snapshotTransport.requests.first?.path == "/v1/sessions/\(learningID)")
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
    {"id":"\(id)","lab":"lab","revision":2,"history":[],"phase":"probe","continuation":"teacher","recovery":{"kind":"\(kind)","turnId":"t"}}
    """
    let snapshot = try WireMapping.snapshot(JSONDecoder().decode(
      Components.Schemas.Snapshot.self, from: Data(wire.utf8)))
    let event = """
    {"type":"agent_end","revision":2,"phase":"probe","recovery":{"kind":"\(kind)","turnId":"t"}}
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
    guard case .ended(_, _, let recovery, _, _) = update else {
      Issue.record("Expected lifecycle state")
      return
    }
    #expect(recovery == expected)
  }

  @Test(arguments: ["reply-missing", "reply-stalled"])
  func missingReplyDecodesInSnapshotAndAgentEndAsExplicitContinuation(kind: String) throws {
    let wire = """
    {"id":"\(id)","revision":2,"history":[],"phase":"teach","continuation":"teacher","recovery":{"kind":"\(kind)","turnId":"t"}}
    """
    let snapshot = try WireMapping.snapshot(JSONDecoder().decode(
      Components.Schemas.Snapshot.self, from: Data(wire.utf8)))
    let event = """
    {"type":"agent_end","revision":2,"phase":"teach","recovery":{"kind":"\(kind)","turnId":"t"}}
    """
    let update = try WireMapping.update(JSONDecoder().decode(
      Components.Schemas.StreamEvent.self, from: Data(event.utf8)))
    let expected: SessionRecovery = kind == "reply-missing" ? .missing(TurnID("t")) :
      .stalled(TurnID("t"))
    #expect(snapshot.recovery == expected)
    #expect(snapshot.recovery.allowsContinue)
    #expect(snapshot.recovery.continuation == TurnID("t"))
    guard case .ended(_, _, let recovery, _, _) = update else {
      Issue.record("Expected lifecycle state")
      return
    }
    #expect(recovery == snapshot.recovery)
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
    {"type":"snapshot","snapshot":{"id":"\(id)","lab":"lab","revision":0,"history":[],"phase":"probe","continuation":"teacher","recovery":{"kind":"none"}}}
    """
    let frames =
      ": keep-alive\n\nevent: snapshot\ndata: \(snapshot)\n\nevent: agent_end\ndata: {\"type\":\"agent_end\",\"revision\":0,\"phase\":\"probe\",\"recovery\":{\"kind\":\"none\"}}\n\n"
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
      #"{"type":"agent_end","revision":1,"phase":"probe","recovery":{"kind":"continue-required","turnId":"t"}}"#,
      #"{"type":"error","message":"failed","retryable":true}"#,
      #"{"type":"message_end","revision":1,"item":{"kind":"text","id":"m","author":"tutor","text":"hello","failed":false}}"#,
      #"{"type":"question","question":{"kind":"recall","id":"q","text":"recall"}}"#,
      #"{"type":"text_delta","turnId":"t","messageId":"m","text":"delta","mode":"replace"}"#,
      #"{"type":"tool_call_start","turnId":"t","occurrence":"q","name":"probe"}"#,
      #"{"type":"tool_call_end","turnId":"t","occurrence":"q","messageId":"result","failed":true}"#,
    ]
    for json in events {
      let event = try JSONDecoder().decode(
        Components.Schemas.StreamEvent.self, from: Data(json.utf8))
      _ = try WireMapping.update(event)
    }
    #expect(events.count == 8)
  }

  @Test(arguments: [false, true])
  func toolCompletionPreservesOnlyIdentityAndFailure(failed: Bool) throws {
    let json = #"{"type":"tool_call_end","turnId":"t","occurrence":"call","messageId":"result","failed":\#(failed)}"#
    let event = try JSONDecoder().decode(Components.Schemas.StreamEvent.self, from: Data(json.utf8))
    guard case .toolEnded(let turn, let occurrence, let message, let actualFailed) = try WireMapping
      .update(event) else {
      Issue.record("Expected tool completion.")
      return
    }
    #expect(turn == TurnID("t"))
    #expect(occurrence == "call")
    #expect(message == "result")
    #expect(actualFailed == failed)
  }

  @Test func questionAnswerRevealBoundary() throws {
    let json =
      #"{"kind":"question","id":"q","question":{"kind":"probe","id":"q","text":"Q","multiSelect":false,"options":[{"label":"A","value":"a"}]},"answer":{"kind":"probe","answeredAt":0,"values":["a"],"dontKnow":false,"confidence":70,"correct":true,"thinking":"why"},"reveal":{"kind":"probe","correctValues":["a"],"explanation":"key"}}"#
    let wire = try JSONDecoder().decode(Components.Schemas.HistoryItem.self, from: Data(json.utf8))
    guard case .question(_, _, let answer, let reveal, _) = try WireMapping.item(wire) else {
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
