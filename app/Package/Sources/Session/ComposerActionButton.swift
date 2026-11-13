import SwiftUI

struct ComposerActionButton: View {
  let stop: Bool
  let enabled: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      ZStack {
        Circle().fill(Color(nsColor: .textColor))
        if stop {
          RoundedRectangle(cornerRadius: 2.5)
            .fill(Color(nsColor: .textBackgroundColor))
            .frame(width: 10, height: 10)
        } else {
          Image(systemName: "arrow.up")
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(Color(nsColor: .textBackgroundColor))
        }
      }
      .frame(width: 28, height: 28)
      .contentShape(.circle)
    }
    .buttonStyle(ComposerActionButtonStyle())
    .accessibilityLabel(stop ? "Stop" : "Send")
    .help(stop ? "Stop the current tutor turn (⌘.)." : "Send message (Return).")
    .disabled(!enabled)
  }
}
