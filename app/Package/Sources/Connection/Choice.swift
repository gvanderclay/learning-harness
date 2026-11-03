import Foundation

public struct Choice: Sendable, Equatable {
  public let value: String
  public let label: String
  public let description: String?
  public init(value: String, label: String, description: String? = nil) {
    self.value = value
    self.label = label
    self.description = description
  }
}
