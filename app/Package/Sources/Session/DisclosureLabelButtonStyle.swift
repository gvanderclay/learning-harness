import SwiftUI

/// Extends the native disclosure's click target without changing the label when pressed.
struct DisclosureLabelButtonStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
  }
}
