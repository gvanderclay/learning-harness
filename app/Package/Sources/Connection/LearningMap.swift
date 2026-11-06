import Foundation

/// One saved `plan_init` result. Every version stays in history in the place it was saved.
public struct LearningMap: Sendable, Equatable {
  public struct Node: Sendable, Equatable {
    public let id: String
    public let title: String
    public init(id: String, title: String) {
      self.id = id
      self.title = title
    }
  }
  public struct Edge: Sendable, Equatable {
    public let from: String
    public let to: String
    public init(from: String, to: String) {
      self.from = from
      self.to = to
    }
  }
  public let version: Int
  public let nodes: [Node]
  public let edges: [Edge]
  public init(version: Int, nodes: [Node], edges: [Edge]) {
    self.version = version
    self.nodes = nodes
    self.edges = edges
  }
}
