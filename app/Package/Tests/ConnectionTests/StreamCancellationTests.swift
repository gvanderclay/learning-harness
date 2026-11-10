import API
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing

@testable import Connection

private struct StreamingTransport: ClientTransport {
  let bytes: AsyncStream<ArraySlice<UInt8>>
  func send(_ request: HTTPRequest, body: HTTPBody?, baseURL: URL, operationID: String) async throws
    -> (HTTPResponse, HTTPBody?)
  {
    (
      HTTPResponse(status: .ok, headerFields: [.contentType: "text/event-stream"]),
      HTTPBody(bytes, length: .unknown)
    )
  }
}

struct StreamCancellationTests {
  @Test(.timeLimit(.minutes(1)))
  func cancellingConsumerClosesTheUnderlyingHTTPBody() async throws {
    let bytes = AsyncStream<ArraySlice<UInt8>>.makeStream()
    let terminated = AsyncStream<Void>.makeStream()
    let restored = AsyncStream<Void>.makeStream()
    bytes.continuation.onTermination = { _ in
      terminated.continuation.yield(())
      terminated.continuation.finish()
    }
    let id = "learning_" + String(repeating: "a", count: 32)
    let snapshot = """
    data: {"type":"snapshot","snapshot":{"id":"\(id)","lab":"lab","revision":0,"history":[],"phase":"probe","continuation":"teacher","recovery":{"kind":"none"}}}


    """
    bytes.continuation.yield(ArraySlice(snapshot.utf8))
    let client = Client(
      serverURL: URL(string: "http://127.0.0.1:1")!,
      transport: StreamingTransport(bytes: bytes.stream))
    let backend = BackendConnection(client: client)
    let reader = Task {
      for try await event in try await backend.watch(SessionID(id)) {
        if case .restored = event { restored.continuation.yield(()) }
      }
    }
    for await _ in restored.stream { break }
    reader.cancel()
    _ = await reader.result
    for await _ in terminated.stream { break }
    #expect(reader.isCancelled)
  }
}
