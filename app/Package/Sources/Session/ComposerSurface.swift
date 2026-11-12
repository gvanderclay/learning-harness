import SwiftUI

/// Shared paint for the composer and its jump capsule; the lesson itself stays flat.
struct ComposerSurface: ViewModifier {
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var focused = false
  var capsule = false

  func body(content: Content) -> some View {
    let dark = colorScheme == .dark
    let shape = RoundedRectangle(cornerRadius: capsule ? 100 : 14)
    content
      .background {
        shape.fill(Color(nsColor: .textBackgroundColor))
          .overlay { shape.fill(Color.primary.opacity(dark ? 0.05 : 0)) }
      }
      .overlay {
        shape.strokeBorder(Color.primary.opacity(focused ? 0.32 : dark ? 0.18 : 0.16),
                           lineWidth: 1)
          // Paseo composer/input/input.tsx:2387–2394, adapted to native focus.
          .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: focused)
      }
      .shadow(color: .black.opacity(dark ? 0.30 : 0.06), radius: 1, y: 1)
      .shadow(color: .black.opacity(dark ? 0.35 : 0.07), radius: dark ? 12 : 10,
              y: dark ? 8 : 6)
  }
}
