import Foundation

public struct CardOption: Sendable, Equatable {
  public let value: String
  public let markdown: String
  public let description: String?
  public init(value: String, markdown: String, description: String?) {
    self.value = value
    self.markdown = markdown
    self.description = description
  }
}
