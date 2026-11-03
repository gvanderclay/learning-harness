import Foundation

public struct CommandID: Hashable, Sendable {
  public let value: UUID
  public init(_ value: UUID) { self.value = value }
}
