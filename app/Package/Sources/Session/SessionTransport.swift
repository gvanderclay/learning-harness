import Connection

struct SessionTransport: Sendable {
  var watch: @Sendable (SessionID) async throws -> AsyncThrowingStream<SessionUpdate, any Error>
  var submit: @Sendable (SessionID, CommandID, SessionAction) async throws -> Acceptance
  var abort: @Sendable (SessionID) async throws -> Void

  init(connection: BackendConnection) {
    watch = { try await connection.watch($0) }
    submit = { try await connection.submit($0, id: $1, action: $2) }
    abort = { try await connection.abort($0) }
  }

  init(
    watch:
      @escaping @Sendable (SessionID) async throws -> AsyncThrowingStream<SessionUpdate, any Error>,
    submit: @escaping @Sendable (SessionID, CommandID, SessionAction) async throws -> Acceptance,
    abort: @escaping @Sendable (SessionID) async throws -> Void
  ) {
    self.watch = watch
    self.submit = submit
    self.abort = abort
  }
}
