import Foundation

/// Presentation data only. Markdown is parsed by the local renderer, never treated as raw HTML.
public struct LessonSection: Codable, Equatable, Sendable, Identifiable {
  public let id: String
  public let blocks: [LessonBlock]
  public var expanded: Bool
  public let streaming: Bool
  /// Authorship remains available to accessibility without a repeated visible label.
  public let author: Author?

  public enum Author: String, Codable, Sendable { case learner, tutor }

  public init(
    id: String, blocks: [LessonBlock], expanded: Bool = false, streaming: Bool = false,
    author: Author? = nil
  ) {
    self.id = id
    self.blocks = blocks
    self.expanded = expanded
    self.streaming = streaming
    self.author = author
  }
}

public struct LessonBlock: Codable, Equatable, Sendable {
  public enum Kind: String, Codable, Sendable {
    case markdown, label, heading, subheading, disclosure
    /// A single quiet tool/process disclosure row, with the same expansion semantics.
    case process
    /// A delivered checked figure, never interpreted as HTML or markdown.
    case figure
    case review, response, option, thinking, reviewLater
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
  /// Repeated option text keeps its answer face even inside the Why disclosure.
  public let face: LessonFace?

  public init(
    _ kind: Kind, _ text: String, children: [LessonBlock] = [], state: State? = nil,
    face: LessonFace? = nil
  ) {
    self.kind = kind
    self.text = text
    self.children = children
    self.state = state
    self.face = face
  }
}
