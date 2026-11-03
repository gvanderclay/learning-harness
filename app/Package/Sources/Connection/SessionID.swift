import Foundation

public struct SessionID: Hashable, Sendable {
  public let value: String
  public init(_ value: String) { self.value = value }
}
