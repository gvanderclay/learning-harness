import Foundation

/// What a learner-file tool returned to the tutor from the learner's allowed folders, saved in
/// the conversation so the learner can inspect exactly what was read.
public struct SourceRead: Sendable, Equatable {
  public enum Tool: Sendable, Equatable { case read, list, find, search, pdf }
  public let tool: Tool
  /// The path or pattern as the tutor asked for it.
  public let target: String
  public let text: String
  public init(tool: Tool, target: String, text: String) {
    self.tool = tool
    self.target = target
    self.text = text
  }
}
