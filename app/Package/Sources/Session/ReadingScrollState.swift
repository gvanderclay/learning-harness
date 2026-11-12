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
    var topInset: Double = 0

    var minimum: Double { -topInset }
    var maximum: Double { max(0, content - viewport) }
    var atBottom: Bool { content <= viewport || maximum - offset <= 2 }
  }

  private(set) var following = true
  private(set) var interacting = false
  private(set) var geometry: Geometry?
  private var layout: ConversationLayout?
  private var pendingOffset: Double?
  private var pendingBottom = false
  private var pendingKeep = false
  private(set) var newerContent = false
  private var pendingShrinkClamp: Double?
  /// The shrink clamp can also land just after our own bottom correction; it is exempt for the
  /// one geometry that follows the acknowledgment within the same layout turn, then it is a
  /// reader move like any other.
  private var lateShrinkClamp: Double?
  var hasPendingDestination: Bool { pendingBottom || pendingOffset != nil }
  static let readingPadding: Double = 32

  func observe(_ next: Geometry) -> Destination? {
    let previous = geometry
    geometry = next
    let resized = previous == nil || previous?.content != next.content
      || previous?.viewport != next.viewport
    let lateClamp = resized ? nil : lateShrinkClamp
    lateShrinkClamp = nil
    if resized { pendingShrinkClamp = nil }
    // A destination we issued owns its completion. Other movement at unchanged
    // dimensions is navigation, including native/AX scrolling without gesture flags.
    let expected = pendingOffset.map { min(next.maximum, max(next.minimum, $0)) }
      ?? (pendingBottom ? next.maximum : nil)
    let acknowledged = expected.map { abs(next.offset - $0) <= 1 } ?? false
    let clamp = pendingBottom ? pendingShrinkClamp : lateClamp
    let shrinkClamped = !interacting
      && previous?.content == next.content && previous?.viewport == next.viewport
      && (clamp.map { abs(next.offset - $0) <= 1 } ?? false)
    if let previous, abs(next.offset - previous.offset) >= 0.5,
       next.content == previous.content, next.viewport == previous.viewport,
       interacting || (!acknowledged && !shrinkClamped) {
      pendingOffset = nil
      pendingBottom = false
      pendingShrinkClamp = nil
      following = next.atBottom
      pendingKeep = false
    }
    if acknowledged {
      if pendingKeep { following = next.atBottom; pendingKeep = false }
      if pendingBottom { lateShrinkClamp = pendingShrinkClamp }
      pendingOffset = nil
      pendingBottom = false
      pendingShrinkClamp = nil
    }
    if following { newerContent = false }
    if shrinkClamped, !acknowledged {
      // AppKit can clamp against the pre-removal viewport before our request
      // lands. Only this exact layout offset is exempt from navigation detection.
      pendingShrinkClamp = nil
      pendingBottom = true
      return .bottom
    }
    if let pendingOffset, !interacting {
      return .offset(pendingOffset)
    }
    // Removing native controls can leave the old offset beyond the new bottom.
    // Correct that shrink before native clamping becomes a separate movement callback.
    let overscrolled = next.maximum > 0 && next.offset > next.maximum + 1
    if following, !interacting, resized, !next.atBottom || overscrolled {
      pendingBottom = true
      if overscrolled, let previous {
        pendingShrinkClamp = min(previous.offset, max(0, next.content - previous.viewport))
      }
      return .bottom
    }
    return nil
  }

  /// The bottom correction was not applied because the native view had already left the
  /// geometry it was decided on. That move is the reader's navigation, reconciled now: waiting
  /// for its geometry fails when that geometry also resizes, since a resize is layout and would
  /// reissue the bottom. Only AppKit's known shrink clamp keeps the request outstanding.
  func correctionSuperseded(nativeOffset offset: Double) {
    guard var current = geometry else { return }
    if pendingBottom, let clamp = pendingShrinkClamp, abs(offset - clamp) <= 1 { return }
    current.offset = offset
    geometry = current
    pendingOffset = nil
    pendingBottom = false
    pendingShrinkClamp = nil
    lateShrinkClamp = nil
    following = current.atBottom
    pendingKeep = false
  }

  /// True while the one-geometry late-clamp exemption is armed.
  var expectsLateShrinkClamp: Bool { lateShrinkClamp != nil }

  /// AppKit's clamp lands in the layout turn that acknowledged our correction; reader input
  /// arrives in a later turn, so the exemption ends with that turn.
  func layoutTurnEnded() {
    lateShrinkClamp = nil
  }

  func interactionChanged(_ active: Bool, geometry next: Geometry) -> Destination? {
    let wasInteracting = interacting
    interacting = active
    if active {
      pendingOffset = nil // A real gesture always wins over an outstanding correction.
      pendingBottom = false
      pendingShrinkClamp = nil
      geometry = next
      pendingKeep = false
      return nil
    }
    if wasInteracting {
      geometry = next
      following = next.atBottom
    }
    return nil
  }

  func contentArrived() {
    if !following { newerContent = true }
  }

  func offersJump(isRunning: Bool) -> Bool {
    !following && (newerContent || isRunning)
  }

  /// Explicit navigation through the same policy and one-shot bridge as normal follow.
  func jumpToLatest() -> Destination? {
    guard geometry != nil else { return nil }
    interacting = false
    following = true
    newerContent = false
    pendingKeep = false
    pendingOffset = nil
    pendingShrinkClamp = nil
    lateShrinkClamp = nil
    pendingBottom = true
    return .bottom
  }

  func documentChanged(_ next: ConversationLayout) -> Destination? {
    let previous = layout
    layout = next
    guard let previous, previous != next, let geometry, !interacting else { return nil }
    let offset = pendingOffset ?? geometry.offset
    // An explicit disclosure hold is reader navigation, including at the bottom. It must
    // take precedence over a pending follow correction, even when the row did not move.
    if let keep = next.keep,
       let before = previous.anchors.first(where: { $0.id == keep }),
       let after = next.anchors.first(where: { $0.id == keep }) {
      following = false
      pendingBottom = false
      pendingShrinkClamp = nil
      lateShrinkClamp = nil
      pendingKeep = true
      let target = max(geometry.minimum, offset + after.top - before.top)
      pendingOffset = target
      return .offset(target)
    }
    guard !following else { return nil }
    let delta = previous.displacement(to: next, at: offset - Self.readingPadding)
    guard abs(delta) >= 0.5 else { return nil }
    let target = max(geometry.minimum, offset + delta)
    pendingOffset = target
    return .offset(target)
  }
}
