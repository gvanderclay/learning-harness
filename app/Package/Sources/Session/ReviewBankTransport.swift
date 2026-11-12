import Connection

struct ReviewBankTransport: Sendable {
  var load: @Sendable () async throws -> ReviewBank.Inbox
  var command: @Sendable (ReviewBank.Command) async throws -> ReviewBank.Outcome

  init(connection: BackendConnection) {
    load = { try await connection.reviewInbox() }
    command = { try await connection.review($0) }
  }
  init(load: @escaping @Sendable () async throws -> ReviewBank.Inbox,
       command: @escaping @Sendable (ReviewBank.Command) async throws -> ReviewBank.Outcome) {
    self.load = load
    self.command = command
  }
}
