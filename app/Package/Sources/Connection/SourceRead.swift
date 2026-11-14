import Foundation

/// What a file or web tool returned to the tutor, saved in the conversation so the learner
/// can inspect exactly what was delivered.
public struct SourceRead: Sendable, Equatable {
  public enum Tool: Sendable, Equatable { case read, list, find, search, pdf, webSearch, webFetch }
  public let tool: Tool
  /// The path, pattern, web query or URL as saved by the tool.
  public let target: String
  public let text: String
  public let title: String?
  public init(tool: Tool, target: String, text: String, title: String? = nil) {
    self.tool = tool
    self.target = target
    self.text = text
    self.title = title
  }
}
