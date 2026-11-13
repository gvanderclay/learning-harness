import Questions
import SwiftUI

struct JumpToLatestView: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let visible: Bool
  let action: () -> Void

  var body: some View {
    ZStack {
      if visible {
        Button("Jump to latest", systemImage: "arrow.down", action: action)
          .font(.system(size: 13))
          .buttonStyle(.plain)
          .padding(.horizontal, 12)
          .frame(height: 28)
          .modifier(ComposerSurface(capsule: true))
          .transition(Motion.jump(reduceMotion: reduceMotion))
      }
    }
  }
}
