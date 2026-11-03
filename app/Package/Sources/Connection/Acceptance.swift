import Foundation

public struct Acceptance: Sendable {
  public let command: CommandID
  public let revision: Int
  public init(command: CommandID, revision: Int) {
    self.command = command
    self.revision = revision
  }
}
