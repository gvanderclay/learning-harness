import SwiftUI

struct CardResultView: View {
  let content: CardContent
  let result: CardResult
  @Binding var explanationExpanded: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      switch result {
      case .skipped:
        Text("Skipped").foregroundStyle(.secondary)
      case .probe(
        let selected, let dontKnow, let correct, let values, let explanation, let confidence,
        let thinking, let reading
      ):
        if let reading { savedReading(reading) }
        Text(dontKnow ? "I don't know" : (correct ? "Correct" : "Not correct"))
          .font(.body.weight(.medium))
        if !selected.isEmpty {
          VStack(alignment: .leading, spacing: 4) {
            Text("Your answer").foregroundStyle(.secondary)
            ForEach(selected, id: \.self) { value in
              LessonContent(markdown: label(value))
            }
          }
        }
        if let confidence { Text("Confidence \(confidence)%").foregroundStyle(.secondary) }
        if let thinking { savedThinking(thinking) }
        DisclosureGroup("Why", isExpanded: $explanationExpanded) {
          VStack(alignment: .leading, spacing: 8) {
            Text("Correct answer").font(.body.weight(.medium))
            ForEach(values, id: \.self) { value in
              LessonContent(markdown: label(value))
            }
            LessonContent(markdown: explanation)
          }
          .padding(.top, 8)
        }
      case .recall(let answer, let committed, let thinking, let reading):
        if let reading { savedReading(reading) }
        Text("Your answer").font(.body.weight(.medium))
        LessonContent(markdown: answer)
        if let thinking { savedThinking(thinking) }
        DisclosureGroup("Tutor's committed answer", isExpanded: $explanationExpanded) {
          LessonContent(markdown: committed).padding(.top, 8)
        }
      case .ask(let selected, let text, let other, let thinking, let reading):
        if let reading { savedReading(reading) }
        Text("Your answer").font(.body.weight(.medium))
        ForEach(selected, id: \.self) { value in LessonContent(markdown: label(value)) }
        if let text { LessonContent(markdown: text) }
        if let other { LessonContent(markdown: other) }
        if let thinking { savedThinking(thinking) }
      }
    }
  }

  private func savedReading(_ reading: String) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text("Your thinking while reading").foregroundStyle(.secondary)
      LessonContent(markdown: reading)
    }
  }

  private func savedThinking(_ thinking: String) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text("Your thinking").foregroundStyle(.secondary)
      LessonContent(markdown: thinking)
    }
  }

  private func label(_ value: String) -> String {
    content.options.first { $0.value == value }?.markdown ?? value
  }
}
