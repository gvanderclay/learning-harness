import Connection
import SwiftUI

/// LearnHarness queued-steers.tsx: quiet, right-aligned waiting lines, not transcript cards.
struct QueuedSteersView: View {
  let steers: [QueuedSteer]
  let canDismiss: Bool
  let dismiss: (String) -> Void

  var body: some View {
    VStack(alignment: .trailing, spacing: 4) {
      ForEach(steers) { steer in
        HStack(spacing: 6) {
          Text(verbatim: steer.text)
            .lineLimit(1)
            .truncationMode(.tail)
            .frame(maxWidth: 240, alignment: .trailing)
            .help("Queued for the tutor: \(steer.text)")
            .accessibilityLabel("Queued message: \(steer.text)")
          Button("Dismiss queued message", systemImage: "xmark") { dismiss(steer.id) }
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
            .disabled(!canDismiss)
            .help("Remove this message before it is delivered")
        }
      }
    }
    .font(.caption)
    .foregroundStyle(.secondary)
    .frame(maxWidth: .infinity, alignment: .trailing)
  }
}
