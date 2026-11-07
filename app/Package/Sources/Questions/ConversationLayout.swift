import Foundation

/// Presentation-only geometry in document points. Node identities survive only while
/// their DOM nodes survive; generation/revision validation belongs to the coordinator.
public struct ConversationLayout: Equatable, Sendable {
  public struct Anchor: Equatable, Sendable {
    public let id: String
    public let top: Double
    public let height: Double

    public init(id: String, top: Double, height: Double) {
      self.id = id
      self.top = top
      self.height = height
    }
  }

  public let height: Double
  public let anchors: [Anchor]
  /// An anchor the learner just acted on, e.g. a Show less control, that should hold its
  /// viewport position through this change instead of the block at the top of the viewport.
  public let keep: String?

  public init(height: Double, anchors: [Anchor], keep: String? = nil) {
    self.height = height
    self.anchors = anchors
    self.keep = keep
  }

  /// Keep an unchanged visible block at the same viewport coordinate. If its
  /// contents were replaced, fall back to a surviving enclosing section.
  public func displacement(to next: Self, at y: Double) -> Double {
    guard y > 0 else { return 0 }
    if let keep = next.keep, let before = anchors.first(where: { $0.id == keep }),
       let after = next.anchors.first(where: { $0.id == keep }) {
      return after.top - before.top
    }
    if y >= height { return next.height - height }
    let positions = Dictionary(
      next.anchors.map { ($0.id, $0) },
      uniquingKeysWith: { first, _ in first }
    )
    let containing = anchors.filter { $0.top <= y && y < $0.top + $0.height }
    for anchor in containing.reversed() {
      if let replacement = positions[anchor.id] {
        return replacement.top - anchor.top
      }
    }
    // A paragraph gap belongs to the next surviving block, not the document end.
    for anchor in anchors where anchor.top > y {
      if let replacement = positions[anchor.id] {
        return replacement.top - anchor.top
      }
    }
    return 0
  }
}
