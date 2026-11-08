import SwiftUI

/// The app's one native motion rule (DESIGN.md "Motion"): a part that appears fades in with a
/// small rise on a short system curve; a part that goes leaves at once. Off under Reduce Motion.
public enum Motion {
  static let duration = 0.2
  /// Points the arriving part rises; a render offset, so layout and scroll geometry never move.
  static let rise: CGFloat = 4

  /// No bounce: `.smooth` is the system's critically damped spring.
  static func arrivalAnimation(reduceMotion: Bool) -> Animation? {
    reduceMotion ? nil : .smooth(duration: duration)
  }

  /// Insertion only. A removal transition would keep the leaving part in the layout while it
  /// fades, so the reading column would shrink a moment later than the follow policy expects
  /// (`decisions.md` §2). The animation rides the transition alone, never the surrounding layout.
  static func arrival(reduceMotion: Bool) -> AnyTransition {
    guard let animation = arrivalAnimation(reduceMotion: reduceMotion) else { return .identity }
    return .asymmetric(
      insertion: .opacity.combined(with: .offset(y: rise)).animation(animation),
      removal: .identity
    )
  }
}

private struct QuietArrival: ViewModifier {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  func body(content: Content) -> some View {
    content.transition(Motion.arrival(reduceMotion: reduceMotion))
  }
}

extension View {
  /// Fades this part in when it appears, per `Motion`. Apply it to the conditionally shown view.
  public func quietArrival() -> some View {
    modifier(QuietArrival())
  }
}
