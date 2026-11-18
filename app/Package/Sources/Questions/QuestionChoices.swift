import ShortcutKit
import SwiftUI

/// One interactive fragment for the complete open list. Stem/details and all controls below
/// it stay in their existing native host.
struct QuestionChoices: View {
  @Environment(\.self) private var environment
  let card: QuestionCard
  let bridge: ChoicesCoordinator
  let disabled: Bool
  let shortcuts: ShortcutStore
  let onReady: @MainActor () -> Void
  let onSubmit: @MainActor () -> Void
  @State private var height: CGFloat = 24

  var body: some View {
    let secondary = Color.secondary.resolve(in: environment)
    ChoicesWebView(card: card,
                   draft: card.draft,
                   otherSelected: card.otherSelected,
                   secondary: "rgba(\(secondary.red * 255), \(secondary.green * 255), \(secondary.blue * 255), \(secondary.opacity))",
                   bridge: bridge, disabled: disabled,
                   shortcuts: shortcuts,
                   submitChords: ChoicesCoordinator.submitChords(for: card,
                                                                 in: shortcuts),
                   height: $height, onReady: onReady, onSubmit: onSubmit)
      .frame(height: height)
  }
}
