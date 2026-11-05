import Foundation

/// Presentation data only. Markdown is parsed by the local renderer, never treated as raw HTML.
public struct LessonSection: Codable, Equatable, Sendable, Identifiable {
  public let id: String
  public let blocks: [LessonBlock]
  public var expanded: Bool

  public init(id: String, blocks: [LessonBlock], expanded: Bool = false) {
    self.id = id
    self.blocks = blocks
    self.expanded = expanded
  }
}

public struct LessonBlock: Codable, Equatable, Sendable {
  public enum Kind: String, Codable, Sendable {
    case markdown, label, heading, subheading, disclosure
  }

  public let kind: Kind
  public let text: String
  public let children: [LessonBlock]

  public init(_ kind: Kind, _ text: String, children: [LessonBlock] = []) {
    self.kind = kind
    self.text = text
    self.children = children
  }
}
