import SwiftUI

/// WebKit can finish the insertion fade before it paints the question. Keep the mounted
/// content measuring normally, then apply the same paint-only arrival once every fragment
/// has rendered. The timeout leaves native controls usable even if a fragment fails.
struct ReadyQuestionArrival: ViewModifier {
  let ready: Bool
  let reduceMotion: Bool
  @State private var visible = false

  static let timeout: Duration = .seconds(1)

  func body(content: Content) -> some View {
    content
      .animation(Motion.arrivalAnimation(reduceMotion: reduceMotion)) { view in
        view.opacity(visible ? 1 : 0)
          .offset(y: visible || reduceMotion ? 0 : Motion.rise)
      }
      .transition(.identity)
      .disabled(!visible)
      .allowsHitTesting(visible)
      .accessibilityHidden(!visible)
      .task(id: ready) {
        if !ready {
          do { try await Task.sleep(for: Self.timeout) } catch { return }
        }
        guard !Task.isCancelled else { return }
        visible = true
      }
  }
}
