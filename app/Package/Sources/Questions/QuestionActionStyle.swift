import SwiftUI

struct QuestionActionStyle: ButtonStyle {
  @Environment(\.isEnabled) private var isEnabled
  @State private var hovered = false
  var prominent = false

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(size: 14, weight: prominent ? .medium : .regular))
      .foregroundStyle(prominent ? Color(nsColor: .textBackgroundColor) : Color.secondary)
      .padding(.horizontal, prominent ? 14 : 10)
      .frame(height: 30)
      .background {
        Capsule().fill(prominent ? Color.primary :
          Color.primary.opacity(hovered || configuration.isPressed ? 0.06 : 0))
      }
      .contentShape(.capsule)
      .compositingGroup()
      .opacity(isEnabled ? (configuration.isPressed && prominent ? 0.8 : 1) :
        prominent ? 0.25 : 0.5)
      .onHover { hovered = $0 }
  }
}
