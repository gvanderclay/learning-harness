import Foundation
import Questions

/// Pure scroll intent/anchor policy. Geometry growth never impersonates user navigation.
@MainActor
final class ReadingScrollState {
  enum Destination: Equatable {
    case bottom
    case offset(Double)
  }

  struct Geometry: Equatable {
    var offset: Double
    var content: Double
    var viewport: Double

    var maximum: Double { max(0, content - viewport) }
    var atBottom: Bool { content <= viewport || maximum - offset <= 2 }
  }

  private(set) var following = true
  private(set) var interacting = false
  private(set) var geometry: Geometry?
  private var layout: ConversationLayout?
  private var pendingOffset: Double?
  private var pendingBottom = false
  var hasPendingDestination: Bool { pendingBottom || pendingOffset != nil }
  static let readingPadding: Double = 32

  func observe(_ next: Geometry) -> Destination? {
    let previous = geometry
    geometry = next
    // A destination we issued owns its completion. Other movement at unchanged
    // dimensions is navigation, including native/AX scrolling without gesture flags.
    let expected = pendingOffset.map { min(next.maximum, max(0, $0)) }
      ?? (pendingBottom ? next.maximum : nil)
    let acknowledged = expected.map { abs(next.offset - $0) <= 1 } ?? false
    if let previous, abs(next.offset - previous.offset) >= 0.5,
       next.content == previous.content, next.viewport == previous.viewport,
       interacting || !acknowledged {
      pendingOffset = nil
      pendingBottom = false
      following = next.atBottom
    }
    if acknowledged {
      pendingOffset = nil
      pendingBottom = false
    }
    if let pendingOffset, !interacting {
      return .offset(pendingOffset)
    }
    let resized = previous == nil || previous?.content != next.content
      || previous?.viewport != next.viewport
    if following, !interacting, resized, !next.atBottom {
      pendingBottom = true
      return .bottom
    }
    return nil
  }

  func interactionChanged(_ active: Bool, geometry next: Geometry) -> Destination? {
    let wasInteracting = interacting
    interacting = active
    if active {
      pendingOffset = nil // A real gesture always wins over an outstanding correction.
      pendingBottom = false
      geometry = next
      return nil
    }
    if wasInteracting {
      geometry = next
      following = next.atBottom
    }
    return nil
  }

  func documentChanged(_ next: ConversationLayout) -> Destination? {
    let previous = layout
    layout = next
    guard let previous, previous != next, let geometry, !following, !interacting else { return nil }
    let offset = pendingOffset ?? geometry.offset
    let delta = previous.displacement(to: next, at: offset - Self.readingPadding)
    guard abs(delta) >= 0.5 else { return nil }
    let target = max(0, offset + delta)
    pendingOffset = target
    return .offset(target)
  }
}
