import SwiftUI

/// The composer family without its shadow; focus changes only the border.
struct QuestionFieldSurface: ViewModifier {
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var focused: Bool

  func body(content: Content) -> some View {
    let dark = colorScheme == .dark
    let shape = RoundedRectangle(cornerRadius: 10)
    content
      .textFieldStyle(.plain)
      .font(.system(size: 16))
      .padding(.horizontal, 14)
      .padding(.vertical, 9)
      .background {
        shape.fill(Color(nsColor: .textBackgroundColor))
          .overlay { shape.fill(Color.primary.opacity(dark ? 0.05 : 0)) }
      }
      .overlay {
        shape.strokeBorder(Color.primary.opacity(focused ? 0.32 : dark ? 0.18 : 0.16),
                           lineWidth: 1)
          .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: focused)
      }
  }
}
