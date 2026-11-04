import SwiftUI

public struct QuestionCardView: View {
  @Bindable private var card: QuestionCard
  private let submit: @MainActor (CardSubmission) async -> Void
  @State private var sendTask: Task<Void, Never>?

  public init(card: QuestionCard, submit: @escaping @MainActor (CardSubmission) async -> Void) {
    self.card = card
    self.submit = submit
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      LessonContent(markdown: card.content.text)
      if let details = card.content.details { LessonContent(markdown: details) }
      if let result = card.result {
        CardResultView(content: card.content, result: result)
      } else {
        ForEach(card.content.options, id: \.value) { option in
          HStack(alignment: .top) {
            Button {
              card.toggle(option.value)
            } label: {
              Label(
                card.draft.selected.contains(option.value) ? "Selected" : "Select",
                systemImage: card.draft.selected.contains(option.value)
                  ? "checkmark.circle.fill" : "circle"
              )
            }
            .accessibilityLabel("Select \(option.markdown)")
            VStack(alignment: .leading) {
              LessonContent(markdown: option.markdown)
              if let description = option.description { LessonContent(markdown: description) }
            }
          }
        }
        switch card.content {
        case .probe:
          Button("I don't know", action: card.chooseDontKnow)
            .buttonStyle(.bordered)
            .accessibilityValue(card.draft.dontKnow ? "Selected" : "Not selected")
          if !card.draft.dontKnow {
            Slider(value: $card.confidencePosition, in: 0...5, step: 1) {
              Text("Confidence \(QuestionCard.confidenceStops[Int(card.confidencePosition)])%")
            }
            .accessibilityValue(
              "\(QuestionCard.confidenceStops[Int(card.confidencePosition)]) percent"
            )
          }
        case .recall:
          TextField("Your answer", text: $card.draft.text, axis: .vertical).lineLimit(3...8)
        case .ask(_, _, let options, _):
          if options.isEmpty {
            TextField("Your answer", text: $card.draft.text, axis: .vertical)
          } else {
            Button("Other…", action: card.toggleOther)
              .accessibilityValue(card.otherSelected ? "Selected" : "Not selected")
            if card.otherSelected {
              TextField("Your other answer", text: $card.draft.other, axis: .vertical)
            }
          }
        }
        TextField("Your thinking (optional)", text: $card.draft.thinking, axis: .vertical)
        if let error = card.error { Text(error).foregroundStyle(.red) }
        HStack {
          Button("Submit answer") { send(card.submission()) }.disabled(!card.canSubmit)
          Button("Skip question") { send(.skip) }.disabled(card.submissionPending)
          if card.submissionPending { ProgressView().controlSize(.small) }
        }
      }
    }
    .padding()
    .background(.quaternary, in: .rect(cornerRadius: 12))
    .onDisappear { sendTask?.cancel() }
  }

  private func send(_ submission: CardSubmission) {
    sendTask?.cancel()
    sendTask = Task { await submit(submission) }
  }
}
