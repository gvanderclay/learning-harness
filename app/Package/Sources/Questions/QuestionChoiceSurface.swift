import SwiftUI

/// Paint the label's full row, extending behind the native radio/checkbox glyph.
/// Keep the native control itself: PickerStyle exposes no public custom glyph API
/// (macOS 27 SDK SwiftUI.swiftinterface, RadioGroupPickerStyle).
struct QuestionChoiceSurface: ViewModifier {
  var selected: Bool
  var separated = false
  var editable = false
  let choose: () -> Void
  @State private var hovered = false

  func body(content: Content) -> some View {
    content
      .environment(\.lessonSurface, Color.primary.opacity(selected ? 0.05 : hovered ? 0.04 : 0))
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.vertical, 9)
      .padding(.trailing, 14)
      .padding(.leading, 4)
      .background {
        RoundedRectangle(cornerRadius: 8)
          .fill(Color.primary.opacity(selected ? 0.05 : hovered ? 0.04 : 0))
          .overlay {
            RoundedRectangle(cornerRadius: 8)
              .strokeBorder(Color.primary.opacity(selected ? 0.55 : 0.14), lineWidth: 1)
          }
          .padding(.leading, -35)
          .contentShape(.rect)
          .onTapGesture { if editable { choose() } }
          .onHover { hovered = $0 }
      }
      .contentShape(.rect)
      .simultaneousGesture(TapGesture().onEnded { if !editable { choose() } })
      .padding(.top, separated ? 4 : 0)
  }
}
