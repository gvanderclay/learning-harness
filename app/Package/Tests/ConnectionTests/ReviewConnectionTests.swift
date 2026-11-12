import API
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Connection

struct ReviewConnectionTests {
  private static let item = #"""
  {"id":"item","sessionId":"learning_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","questionId":"original","text":"Which?","savedAt":100,"sourceAnsweredAt":50,"dueAt":259200100,"version":2,"isMistake":true,"reviewCount":1}
  """#

  @Test func generatedInboxAndPendingUseFreshIdentityWithoutAReveal() async throws {
    let transport = ReviewTransport(response: #"""
    {"items":[\#(Self.item)],"pending":[{"id":"fresh","itemId":"item","version":1,"startedAt":10,"question":{"id":"fresh","kind":"probe","text":"Which?","multiSelect":false,"options":[{"value":"a","label":"A"},{"value":"b","label":"B"}]}}]}
    """#)
    let url = try #require(URL(string: "http://127.0.0.1:1234"))
    let connection = BackendConnection(client: Client(serverURL: url, transport: transport,
                                                      middlewares: [
                                                        BearerAuth(token: "test-secret")
                                                      ]))
    let inbox = try await connection.reviewInbox()
    #expect(inbox.items.first?.dueAt == Date(timeIntervalSince1970: 259200.1))
    #expect(inbox.pending.first?.id == "fresh")
    #expect(inbox.pending.first?.question.id.value == "fresh")
    #expect(await transport.path == "/v1/review")
    #expect(await transport.bearer == "Bearer test-secret")
  }

  @Test func generatedSubmissionSendsTheExactAnswerAndMapsSavedReveal() async throws {
    let transport = ReviewTransport(response: #"""
    {"kind":"result","attemptId":"fresh","item":\#(Self.item),"answer":{"kind":"probe","answeredAt":100,"values":["b"],"dontKnow":false,"correct":true,"confidence":70},"reveal":{"kind":"probe","correctValues":["b"],"explanation":"Saved key"}}
    """#)
    let url = try #require(URL(string: "http://127.0.0.1:1234"))
    let connection = BackendConnection(client: Client(serverURL: url, transport: transport))
    let input = LearnerInput.submit(values: ["b"], dontKnow: false, text: nil, other: nil,
                                    confidence: 70, thinking: nil, thinkingWhileReading: nil)
    let outcome = try await connection.review(.answer(id: "receipt", attempt: "fresh", version: 1,
                                                      input: input))
    guard case .result(let attempt, let item, let answer, let reveal) = outcome else {
      Issue.record("Expected a saved result")
      return
    }
    #expect(attempt == "fresh")
    #expect(item.version == 2)
    #expect(answer == .probe(values: ["b"], dontKnow: false, confidence: 70, correct: true,
                             thinking: nil))
    #expect(reveal == .probe(correctValues: ["b"], explanation: "Saved key"))
    let body = try #require(await transport.body)
    let command = try JSONDecoder().decode(Components.Schemas.ReviewCommand.self,
                                           from: Data(body.utf8))
    #expect(command.value3?.id == "receipt")
    #expect(command.value3?.attemptId == "fresh")
    #expect(command.value3?.version == 1)
    #expect(command.value3?.answer.value2?.values == ["b"])
    #expect(await transport.path == "/v1/review/commands")
  }
}
private actor ReviewTransport: ClientTransport {
  let response: String
  var body: String?
  var path: String?
  var bearer: String?
  init(response: String) { self.response = response }
  func send(_ request: HTTPRequest, body: HTTPBody?, baseURL: URL,
            operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
    path = request.path
    bearer = request.headerFields[.authorization]
    if let body { self.body = try await String(collecting: body, upTo: 100000) }
    return (HTTPResponse(status: .ok, headerFields: [.contentType: "application/json"]),
            HTTPBody(response))
  }
}
