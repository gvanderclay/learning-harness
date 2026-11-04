import SwiftUI

struct CardResultView: View {
  let content: CardContent
  let result: CardResult

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      switch result {
      case .skipped: Text("Skipped")
      case .probe(
        let selected, let dontKnow, let correct, let values, let explanation, let confidence,
        let thinking
      ):
        Text(dontKnow ? "I don't know" : (correct ? "Correct" : "Not correct"))
          .font(.headline)
        ForEach(selected, id: \.self) { value in
          LessonContent(markdown: "Your answer: " + label(value))
        }
        if let confidence { Text("Confidence \(confidence)%") }
        ForEach(values, id: \.self) { value in
          LessonContent(markdown: "Correct answer: " + label(value))
        }
        LessonContent(markdown: explanation)
        if let thinking { LessonContent(markdown: "Your thinking: " + thinking) }
      case .recall(let answer, let committed, let thinking):
        Text("Your answer").font(.headline)
        LessonContent(markdown: answer)
        Text("Tutor's committed answer").font(.headline)
        LessonContent(markdown: committed)
        if let thinking { LessonContent(markdown: "Your thinking: " + thinking) }
      case .ask(let selected, let text, let other, let thinking):
        ForEach(selected, id: \.self) { value in LessonContent(markdown: label(value)) }
        if let text { LessonContent(markdown: text) }
        if let other { LessonContent(markdown: other) }
        if let thinking { LessonContent(markdown: "Your thinking: " + thinking) }
      }
    }
  }

  private func label(_ value: String) -> String {
    content.options.first { $0.value == value }?.markdown ?? value
  }
}
