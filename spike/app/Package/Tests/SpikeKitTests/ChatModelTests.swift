import Foundation
import HTTPTypes
import OpenAPIRuntime
import SpikeAPI
import Testing

@testable import SpikeKit

/// Returns a canned SSE body for the events operation and 202 for sends; records auth headers.
private struct ScriptedTransport: ClientTransport {
  let sse: String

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
