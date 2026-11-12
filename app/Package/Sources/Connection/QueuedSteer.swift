import Foundation

public struct QueuedSteer: Sendable, Equatable, Identifiable {
  public let id: String
  public let text: String

  public init(id: String, text: String) {
    self.id = id
    self.text = text
  }
}
