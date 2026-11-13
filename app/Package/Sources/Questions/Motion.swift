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

  /// Hermes styles.css:2682–2725: directional, bounded jump-button appearance.
  /// The owner-approved variant uses 1.06 rather than upstream's 1.1 initial scale.
  public static func jump(reduceMotion: Bool) -> AnyTransition {
    guard !reduceMotion else { return .identity }
    return .asymmetric(
      insertion: .opacity.combined(with: .offset(y: 5)).combined(with: .scale(scale: 1.06))
        .animation(.timingCurve(0.22, 1, 0.36, 1, duration: 0.2)),
      removal: .opacity.animation(.easeIn(duration: 0.18))
    )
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
