import SwiftUI

public struct QuestionCardView: View {
  @Bindable private var card: QuestionCard
  private let submit: @MainActor (CardSubmission) async -> Void
  @State private var submissionTask = QuestionSubmission()

  private enum Selection: Hashable {
    case option(String), dontKnow, other
  }

  public init(card: QuestionCard, submit: @escaping @MainActor (CardSubmission) async -> Void) {
    self.card = card
    self.submit = submit
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      LessonContent(markdown: card.content.text)
      if let details = card.content.details { LessonContent(markdown: details) }
      if let result = card.result {
        CardResultView(
          content: card.content, result: result,
          explanationExpanded: $card.explanationExpanded
        )
      } else {
        answerControls
          .disabled(card.submissionPending)
        if let error = card.error {
          Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
        }
        HStack(spacing: 16) {
          Button("Submit answer") { send(card.submission()) }
            .buttonStyle(.borderedProminent)
            .disabled(!card.canSubmit)
          Button("Skip question") { send(.skip) }
            .buttonStyle(.link)
            .disabled(card.submissionPending)
          if card.submissionPending { ProgressView().controlSize(.small) }
        }
      }
    }
    .onDisappear { submissionTask.disappear(result: card.result) }
  }

  private var answerControls: some View {
    VStack(alignment: .leading, spacing: 16) {
      if !card.content.options.isEmpty {
        if card.content.multiSelect {
          multipleChoices
        } else {
          Picker("Your answer", selection: singleSelection) {
            ForEach(card.content.options, id: \.value) { option in
              optionLabel(option)
                .accessibilityLabel(option.markdown)
                .tag(Selection.option(option.value))
            }
            if case .probe = card.content {
              Text("I don't know")
                .font(.system(size: 16))
                .frame(minHeight: 24, alignment: .leading)
                .tag(Selection.dontKnow)
            }
            if case .ask = card.content {
              Text("Other…")
                .font(.system(size: 16))
                .frame(minHeight: 24, alignment: .leading)
                .tag(Selection.other)
            }
          }
          .pickerStyle(.radioGroup)
          .labelsHidden()
        }
      }
      switch card.content {
      case .probe:
        if !card.draft.dontKnow { confidence }
      case .recall:
        TextField("Your answer", text: $card.draft.text, axis: .vertical)
          .lineLimit(3...8)
          .textFieldStyle(.roundedBorder)
      case .ask(_, _, let options, _):
        if options.isEmpty {
          TextField("Your answer", text: $card.draft.text, axis: .vertical)
            .lineLimit(1...8)
            .textFieldStyle(.roundedBorder)
        } else if card.otherSelected {
          TextField("Your other answer", text: $card.draft.other, axis: .vertical)
            .lineLimit(1...8)
            .textFieldStyle(.roundedBorder)
        }
      }
      TextField("Your thinking (optional)", text: $card.draft.thinking, axis: .vertical)
        .lineLimit(1...6)
        .textFieldStyle(.roundedBorder)
    }
  }

  private var multipleChoices: some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(card.content.options, id: \.value) { option in
        Toggle(isOn: Binding(
          get: { card.draft.selected.contains(option.value) },
          set: { selected in
            if selected != card.draft.selected.contains(option.value) { card.toggle(option.value) }
          }
        )) {
          optionLabel(option)
        }
        .toggleStyle(.checkbox)
        .accessibilityLabel(option.markdown)
      }
      if case .probe = card.content {
        Button("I don't know", action: card.chooseDontKnow)
          .accessibilityValue(card.draft.dontKnow ? "Selected" : "Not selected")
      }
      if case .ask = card.content {
        Toggle("Other…", isOn: Binding(
          get: { card.otherSelected },
          set: { selected in
            if selected != card.otherSelected { card.toggleOther() }
          }
        ))
        .toggleStyle(.checkbox)
      }
    }
  }

  private func optionLabel(_ option: CardOption) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      LessonContent(markdown: option.markdown)
      if let description = option.description { LessonContent(markdown: description) }
    }
  }

  private var singleSelection: Binding<Selection?> {
    Binding(
      get: {
        if card.draft.dontKnow { return .dontKnow }
        if card.otherSelected { return .other }
        return card.content.options.first { card.draft.selected.contains($0.value) }
          .map { .option($0.value) }
      },
      set: { selection in
        switch selection {
        case .option(let value): card.toggle(value)
        case .dontKnow: card.chooseDontKnow()
        case .other: card.toggleOther()
        case nil: break
        }
      }
    )
  }

  private var confidence: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text("Confidence \(QuestionCard.confidenceStops[Int(card.confidencePosition)])%")
        .foregroundStyle(.secondary)
        .monospacedDigit()
      Slider(value: $card.confidencePosition, in: 0...5, step: 1) {
        Text("Confidence")
      }
      .labelsHidden()
      .accessibilityValue("\(QuestionCard.confidenceStops[Int(card.confidencePosition)]) percent")
      HStack {
        ForEach(Array(QuestionCard.confidenceStops.enumerated()), id: \.offset) { index, stop in
          if index > 0 { Spacer(minLength: 0) }
          Text("\(stop)")
        }
      }
      .font(.caption)
      .foregroundStyle(.secondary)
      .accessibilityHidden(true)
    }
    .frame(maxWidth: 280)
  }

  private func send(_ submission: CardSubmission) {
    submissionTask.start { await submit(submission) }
  }
}
