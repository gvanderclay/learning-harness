import Connection

struct SessionTransport: Sendable {
  var watch: @Sendable (SessionID) async throws -> AsyncThrowingStream<SessionUpdate, any Error>
  var submit: @Sendable (SessionID, CommandID, SessionAction) async throws -> Acceptance
  var abort: @Sendable (SessionID) async throws -> Void
  var commandAccepted: @Sendable (SessionID, CommandID, SessionAction) async throws -> Bool

  init(connection: BackendConnection) {
    watch = { try await connection.watch($0) }
    submit = { try await connection.submit($0, id: $1, action: $2) }
    abort = { try await connection.abort($0) }
    commandAccepted = { try await connection.commandAccepted($0, id: $1, action: $2) }
  }

  init(
    watch:
    @escaping @Sendable (SessionID) async throws -> AsyncThrowingStream<SessionUpdate, any Error>,
    submit: @escaping @Sendable (SessionID, CommandID, SessionAction) async throws -> Acceptance,
    abort: @escaping @Sendable (SessionID) async throws -> Void,
    commandAccepted: @escaping @Sendable (SessionID, CommandID, SessionAction) async throws
      -> Bool = { _, _, _ in throw ConnectionFailure.invalidResponse }
  ) {
    self.watch = watch
    self.submit = submit
    self.abort = abort
    self.commandAccepted = commandAccepted
  }
}
