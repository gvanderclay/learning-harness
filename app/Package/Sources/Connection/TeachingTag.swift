import Foundation

/// Where a teacher question sits in the learning map. A tag locates the conversation;
/// it never records mastery or completion.
public struct TeachingTag: Sendable, Equatable {
  public enum Kind: Sendable, Equatable { case predict, check }
  public let nodeID: String
  public let kind: Kind
  public init(nodeID: String, kind: Kind) {
    self.nodeID = nodeID
    self.kind = kind
  }
}
