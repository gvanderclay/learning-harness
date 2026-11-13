import SwiftUI

/// Owns disabled paint once, rather than adding PlainButtonStyle's dimming to our opacity.
struct ComposerActionButtonStyle: ButtonStyle {
  @Environment(\.isEnabled) private var isEnabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .compositingGroup()
      .opacity(isEnabled ? (configuration.isPressed ? 0.8 : 1) : 0.25)
  }
}
