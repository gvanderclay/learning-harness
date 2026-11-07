import Foundation

/// Presentation data only. Markdown is parsed by the local renderer, never treated as raw HTML.
public struct LessonSection: Codable, Equatable, Sendable, Identifiable {
  public let id: String
  public let blocks: [LessonBlock]
  public var expanded: Bool
  public let streaming: Bool

  public init(
    id: String, blocks: [LessonBlock], expanded: Bool = false, streaming: Bool = false
  ) {
    self.id = id
    self.blocks = blocks
    self.expanded = expanded
    self.streaming = streaming
  }
}

public struct LessonBlock: Codable, Equatable, Sendable {
  public enum Kind: String, Codable, Sendable {
    case markdown, label, heading, subheading, disclosure
    case review, response, option, thinking
    /// Tool output shown verbatim as plain text (never markdown), capped at a fixed height with
    /// a per-step Show all when cut off.
    case output
    /// Learner-authored text shown as typed: line breaks kept, no markdown or math, as
    /// LearnHarness renders the learner's messages.
    case plain
  }

  /// Display state derived only from an authoritative saved result, never a draft.
  public enum State: String, Codable, Sendable {
    case correct, incorrect, dontKnow, selected, selectedCorrect, selectedIncorrect
  }

  public let kind: Kind
  public let text: String
  public let children: [LessonBlock]
  public let state: State?

  public init(
    _ kind: Kind, _ text: String, children: [LessonBlock] = [], state: State? = nil
  ) {
    self.kind = kind
    self.text = text
    self.children = children
    self.state = state
  }
}
