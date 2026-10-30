import SpikeAPI
import SwiftUI

/// The quiz card: options, "I don't know", a confidence slider hidden on "I don't know", a thinking field.
public struct QuizCardView: View {
  @Bindable var card: QuizCard
  let submit: () -> Void

  public init(card: QuizCard, submit: @escaping () -> Void) {
    self.card = card
    self.submit = submit
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(card.isPrediction ? "Prediction" : "Check")
        .font(.caption)
        .foregroundStyle(.secondary)
      if card.revealed {
        content
      } else {
        Button("Check your understanding") { card.revealed = true }
      }
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.accentColor.opacity(0.5)))
  }

  @ViewBuilder private var content: some View {
    Text(card.question.question)
      .font(.headline)
      .textSelection(.enabled)
    if let details = card.question.details {
      Text(details).font(.callout).foregroundStyle(.secondary)
    }
    ForEach(card.question.options, id: \.value) { option in
      row(option.label, isOn: card.selected.contains(option.value), mark: mark(option.value)) {
        card.toggle(option.value)
      }
    }
    row("I don't know", isOn: card.dontKnow, mark: nil) { card.chooseDontKnow() }
    if !card.dontKnow {
      VStack(alignment: .leading, spacing: 2) {
        Text("Confidence that this is right: \(card.confidence)%").font(.callout)
        Slider(
          value: Binding(
            get: { Double(card.confidenceIndex) },
            set: { card.confidenceIndex = Int($0.rounded()) }
          ),
          in: 0...Double(QuizCard.confidenceStops.count - 1),
          step: 1
        )
      }
      .disabled(card.isLocked)
    }
    TextField("Your thinking (optional)", text: $card.thinking, axis: .vertical)
      .lineLimit(2...6)
      .textFieldStyle(.roundedBorder)
      .disabled(card.isLocked)
    if let result = card.result {
      Text(verdict(result)).bold()
      Button(card.whyOpen ? "Hide why" : "Why") { card.whyOpen.toggle() }
        .buttonStyle(.plain)
        .font(.caption)
        .foregroundStyle(.secondary)
      if card.whyOpen {
        Text("\(Text("Why:").bold()) \(result.explanation)")
          .textSelection(.enabled)
          .padding(8)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(Color.secondary.opacity(0.1))
          .clipShape(RoundedRectangle(cornerRadius: 8))
      }
    } else {
      Button(card.isSubmitting ? "Submitting…" : "Submit", action: submit)
        .disabled(!card.canSubmit)
        .keyboardShortcut(.return, modifiers: .command)
    }
    if let error = card.error {
      Text(error).foregroundStyle(.red)
    }
  }

  private func verdict(_ result: Components.Schemas.AnswerResult) -> String {
    if card.dontKnow { return "Not answered" }
    return result.correct ? "Correct" : "Not right"
  }

  /// After answering, marks the correct options.
  private func mark(_ value: String) -> Bool? {
    guard let result = card.result else { return nil }
    return result.correctValues.contains(value)
  }

  private func row(
    _ label: String, isOn: Bool, mark: Bool?, action: @escaping () -> Void
  ) -> some View {
    Button(action: action) {
      HStack(alignment: .firstTextBaseline) {
        Image(systemName: symbol(isOn))
        Text(label).frame(maxWidth: .infinity, alignment: .leading)
        if mark == true {
          Image(systemName: "checkmark").foregroundStyle(.green)
        }
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .disabled(card.isLocked)
  }

  private func symbol(_ isOn: Bool) -> String {
    if card.question.multiSelect {
      return isOn ? "checkmark.square.fill" : "square"
    }
    return isOn ? "largecircle.fill.circle" : "circle"
  }
}
