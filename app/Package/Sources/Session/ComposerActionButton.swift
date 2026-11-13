import SwiftUI

struct ComposerActionButton: View {
  let stop: Bool
  let enabled: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      ZStack {
        Circle().fill(.primary)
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
    .buttonStyle(.plain)
    .accessibilityLabel(stop ? "Stop" : "Send")
    .help(stop ? "Stop the current tutor turn (⌘.)." : "Send message (Return).")
    .disabled(!enabled)
    .opacity(enabled ? 1 : 0.25)
  }
}
