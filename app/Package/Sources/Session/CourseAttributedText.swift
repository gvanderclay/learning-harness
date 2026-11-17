import Connection
import SwiftUI

/// A course sentence. The builder's own text carries one quiet italic mark beside it.
struct CourseAttributedText: View {
  let value: CourseAttributed
  var font: Font = .system(size: 16)
  var marksOrigin = true

  var body: some View {
    Text(attributed)
      .font(font)
      .textSelection(.enabled)
  }

  private var attributed: AttributedString {
    var text = AttributedString(value.text)
    if marksOrigin, value.origin == .builder {
      var mark = AttributedString("  Builder’s own")
      mark.font = .system(size: 12).italic()
      mark.foregroundColor = .secondary
      text.append(mark)
    }
    return text
  }
}

/// The mark for a whole group that is the builder's own, written once beside the group's title.
struct CourseBuilderMark: View {
  var body: some View {
    Text("Builder’s own")
      .font(.system(size: 12))
      .italic()
      .foregroundStyle(.secondary)
  }
}
