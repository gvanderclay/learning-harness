import SwiftUI

public struct QuestionCardView: View {
  @Bindable private var card: QuestionCard
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  private let submit: @MainActor (CardSubmission) async -> Void
  private let retainsAnsweredControls: Bool
  private var showsControls: Bool { card.result == nil || retainsAnsweredControls }
  private var pending: Bool {
    card.submissionPending || (retainsAnsweredControls && card.result != nil) }
  @State private var submissionTask = QuestionSubmission()
  @State private var readingSelection: TextSelection?
  @State private var answerSelection: TextSelection?
  @State private var otherSelection: TextSelection?
  @State private var thinkingSelection: TextSelection?
  @State private var checkHovered = false
  @State private var readyFragments: Set<Fragment> = []
  @FocusState private var thinkingFocused: Bool
  @FocusState private var answerFocused: Bool

  /// The native answer rows' size: DESIGN.md's 16 pt body, which tutor-authored option
  /// fragments match in system sans (`lesson.css` `.answer-text`).
  static let answerTextSize: CGFloat = 16

  private enum Fragment: Hashable {
    case stem, details, option(String), description(String)
  }

  private var expectedFragments: Set<Fragment> {
    var fragments: Set<Fragment> = [.stem]
    if card.content.details != nil { fragments.insert(.details) }
    if showsControls {
      for option in card.content.options {
        fragments.insert(.option(option.value))
        if option.description != nil { fragments.insert(.description(option.value)) }
      }
    }
    return fragments
  }

  private enum Selection: Hashable {
    case option(String), dontKnow, other
  }

  public init(card: QuestionCard, retainsAnsweredControls: Bool = false,
              submit: @escaping @MainActor (CardSubmission) async -> Void) {
    self.retainsAnsweredControls = retainsAnsweredControls
    self.card = card
    self.submit = submit
  }

  public var body: some View {
    if card.role == .check, showsControls {
      // Upstream keeps the reading-thinking field mounted above the check, collapsed or open.
      VStack(alignment: .leading, spacing: 16) {
        readingThinking
        if card.needsReveal { checkInvitation } else { question }
      }
      .quietArrival()
    } else {
      question
    }
  }

  /// A quiet field for thoughts while reading the teaching. It rides the check's answer as
  /// its own saved channel, never merged into "Your thinking".
  private var readingThinking: some View {
    VStack(alignment: .leading, spacing: 4) {
      FieldLabel("Thinking while reading")
      TextField(
        "Whatever comes to mind as you read", text: $card.draft.thinkingWhileReading,
        selection: $readingSelection, axis: .vertical
      )
      .lineLimit(1...6)
      .textFieldStyle(.roundedBorder)
      .disabled(card.submissionPending)
      .shiftReturnInsertsLineBreak(
        $card.draft.thinkingWhileReading, selection: $readingSelection,
        excluding: [.command, .control]
      )
      // Upstream: while the check waits closed, Return opens it; Shift-Return is a new line.
      // Once open, Return keeps the field's ordinary behavior.
      .onKeyPress(.return, phases: [.down, .repeat]) { press in
        guard card.needsReveal, CheckInvitation.returnOpensCheck(press.modifiers) else {
          return .ignored
        }
        if press.phase == .down { card.reveal() }
        return .handled
      }
    }
  }

  /// Collapsed check: the invitation and a one-line teaser, so reading the teaching comes
  /// first while the learner can see what the check is about. The disc and ordinary ink copy
  /// LearnHarness `components/question-dock.tsx` 217–227 and `app/globals.css` 36–41, 74–79;
  /// Open stays beside the title.
  private var checkInvitation: some View {
    let teaser = CheckInvitation.teaser(card.content.text)
    return Button { card.reveal() } label: {
      HStack(spacing: 12) {
        Image(systemName: "play.fill")
          .font(.system(size: 14))
          .foregroundStyle(.primary)
          .frame(width: 28, height: 28)
          .background(.primary.opacity(0.15), in: .circle)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("Check your understanding").font(.system(size: 14, weight: .medium))
            HStack(alignment: .firstTextBaseline, spacing: 4) {
              Text("Open")
              Image(systemName: "chevron.right").accessibilityHidden(true)
            }
            .font(.system(size: 14, weight: .medium))
            .foregroundStyle(.primary)
            .fixedSize()
          }
          if !teaser.isEmpty {
            Text(teaser)
              .font(.system(size: 14))
              .foregroundStyle(.secondary)
              .lineLimit(1)
              .truncationMode(.tail)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .foregroundStyle(.primary)
      .padding(.horizontal, 8)
      .padding(.vertical, 12)
      .background(.quaternary.opacity(checkHovered ? 1 : 0), in: .rect(cornerRadius: 6))
      .contentShape(Rectangle())
    }
    .buttonStyle(.borderless)
    .onHover { checkHovered = $0 }
    .accessibilityLabel("Check your understanding")
    .accessibilityValue(teaser)
    .accessibilityHint("Opens the question")
    // Keep the disc on the reading edge while the hover surface extends into the gutter.
    .padding(.horizontal, -8)
  }

  private var question: some View {
    VStack(alignment: .leading, spacing: 16) {
      if let label = card.role.label { Text(label).foregroundStyle(.secondary) }
      LessonContent(markdown: card.content.text) { readyFragments.insert(.stem) }
      if let details = card.content.details {
        LessonContent(markdown: details) { readyFragments.insert(.details) }
      }
      // An answered card leaves this view for the conversation document
      // (`QuestionCardDocument`), so only the open question's controls are native here.
      if showsControls {
        answerControls
          .disabled(card.submissionPending)
        if let error = card.error {
          Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
        }
        HStack(spacing: 8) {
          Button("Submit answer") { send(card.submission()) }
            .buttonStyle(QuestionActionStyle(prominent: true))
            .disabled(!card.canSubmit)
          Button("Skip question") { send(.skip) }
            .buttonStyle(QuestionActionStyle())
            .disabled(card.submissionPending)
          if pending { ProgressView().controlSize(.small) }
        }
      }
    }
    .modifier(ReadyQuestionArrival(ready: readyFragments.isSuperset(of: expectedFragments),
                                   reduceMotion: reduceMotion))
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
                .modifier(QuestionChoiceSurface(selected: card.draft.selected
                    .contains(option.value)) {
                  singleSelection.wrappedValue = .option(option.value)
                })
                .accessibilityLabel(option.markdown)
                .tag(Selection.option(option.value))
            }
            if case .probe = card.content {
              dontKnowLabel
                .modifier(QuestionChoiceSurface(selected: card.draft.dontKnow, separated: true) {
                  card.chooseDontKnow()
                })
                .tag(Selection.dontKnow)
            }
            if case .ask = card.content {
              otherField
                .modifier(QuestionChoiceSurface(selected: card.otherSelected, editable: true) {
                  if !card.otherSelected { card.toggleOther() }
                })
                .tag(Selection.other)
            }
          }
          .pickerStyle(.radioGroup)
          .labelsHidden()
          .tint(Color(nsColor: .textColor))
          .padding(.leading, 14)
        }
      }
      switch card.content {
      case .probe:
        if !card.draft.dontKnow { confidence }
      case .recall:
        typedAnswer(lines: 3...8)
      case .ask(_, _, let options, _):
        if options.isEmpty { typedAnswer(lines: 1...8) }
      }
      thinking
    }
  }

  /// The typed answer for recall and text-only ask, under a persistent "Your answer" label so
  /// ownership survives typing, as it does for "Your thinking" (LearnHarness
  /// `components/question-dock.tsx` 849–851, 876).
  private func typedAnswer(lines: ClosedRange<Int>) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      FieldLabel("Your answer")
      TextField(
        "Your answer", text: $card.draft.text, selection: $answerSelection,
        prompt: Text("Type your answer…"), axis: .vertical
      )
      .lineLimit(lines)
      .focused($answerFocused)
      .modifier(QuestionFieldSurface(focused: answerFocused))
      .accessibilityLabel("Your answer")
      .shiftReturnInsertsLineBreak(
        $card.draft.text, selection: $answerSelection, excluding: [.command, .control]
      )
      .onSubmit { if card.canSubmit { send(card.submission()) } }
      // AppKit does not route modified Return through a vertical field's onSubmit.
      .onKeyPress(.return, phases: [.down, .repeat]) { press in
        guard !press.modifiers.isDisjoint(with: [.command, .control]) else { return .ignored }
        if press.phase == .down, card.canSubmit { send(card.submission()) }
        return .handled
      }
    }
  }

  /// The learner's half of the question, labelled and never called optional (LearnHarness
  /// `components/question-dock.tsx` 44–55, 849–851, 905–911). Teaching invites depth with a
  /// taller field; probing stays one line.
  private var thinking: some View {
    VStack(alignment: .leading, spacing: 4) {
      FieldLabel("Your thinking")
      TextField(
        "Your thinking", text: $card.draft.thinking, selection: $thinkingSelection,
        prompt: Text("Why this answer? Whatever comes to mind."), axis: .vertical
      )
      .lineLimit(card.role == .none ? 1...6 : 3...6)
      .modifier(QuestionFieldSurface(focused: thinkingFocused))
      .focused($thinkingFocused)
      .accessibilityLabel("Your thinking")
      .shiftReturnInsertsLineBreak(
        $card.draft.thinking, selection: $thinkingSelection, excluding: [.command, .control]
      )
      .onSubmit { if card.canSubmit { send(card.submission()) } }
      .onKeyPress(.return, phases: [.down, .repeat]) { press in
        guard !press.modifiers.isDisjoint(with: [.command, .control]) else { return .ignored }
        if press.phase == .down, card.canSubmit { send(card.submission()) }
        return .handled
      }
    }
  }

  /// Upstream's Other is an option row: the radio or checkbox with an inline one-line field,
  /// always shown. Typing selects the row, and every Return, with or without Shift, submits
  /// (LearnHarness `components/question-dock.tsx` 669–735, the Other `PathInput`).
  private var otherField: some View {
    TextField(
      "Other", text: Binding(get: { card.draft.other }, set: card.editOther),
      selection: $otherSelection, prompt: Text("Type your own answer…")
    )
    .textFieldStyle(.roundedBorder)
    .onSubmit { if card.canSubmit { send(card.submission()) } }
    .accessibilityLabel("Other answer")
    // Inside the radio picker the key-view loop sends Tab to an earlier option; go on to the
    // thinking field, as checkbox mode and the field's place in the card already do.
    .onKeyPress(.tab, phases: .down) { press in
      guard press.modifiers.isEmpty else { return .ignored }
      thinkingFocused = true
      return .handled
    }
  }

  private var multipleChoices: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(card.content.options, id: \.value) { option in
        Toggle(isOn: Binding(
          get: { card.draft.selected.contains(option.value) },
          set: { selected in
            if selected != card.draft.selected.contains(option.value) { card.toggle(option.value) }
          }
        )) {
          optionLabel(option)
            .modifier(QuestionChoiceSurface(selected: card.draft.selected.contains(option.value)) {
              card.toggle(option.value)
            })
        }
        .toggleStyle(.checkbox)
        .tint(Color(nsColor: .textColor))
        .padding(.leading, 14)
        .accessibilityLabel(option.markdown)
      }
      if case .probe = card.content {
        // Upstream uses the same option-row layout and radio circle in both modes
        // (LearnHarness question-dock.tsx 638–667). Keep our native radio control and
        // existing chooseDontKnow semantics: clear options and omit confidence.
        Picker("I don't know", selection: Binding<Selection?>(
          get: { card.draft.dontKnow ? .dontKnow : nil },
          set: { if $0 == .dontKnow { card.chooseDontKnow() } }
        )) {
          dontKnowLabel
            .modifier(QuestionChoiceSurface(selected: card.draft.dontKnow, separated: true) {
              card.chooseDontKnow()
            })
            .tag(Selection.dontKnow)
        }
        .pickerStyle(.radioGroup)
        .labelsHidden()
        .tint(Color(nsColor: .textColor))
        .padding(.leading, 14)
        .accessibilityValue(card.draft.dontKnow ? "Selected" : "Not selected")
      }
      if case .ask = card.content {
        Toggle(isOn: Binding(
          get: { card.otherSelected },
          set: { selected in
            if selected != card.otherSelected { card.toggleOther() }
          }
        )) {
          otherField
            .modifier(QuestionChoiceSurface(selected: card.otherSelected, editable: true) {
              card.toggleOther()
            })
        }
        .toggleStyle(.checkbox)
        .tint(Color(nsColor: .textColor))
        .padding(.leading, 14)
      }
    }
  }

  private var dontKnowLabel: some View {
    Text("I don't know")
      .font(.system(size: Self.answerTextSize))
      .foregroundStyle(.secondary)
      .frame(minHeight: 24, alignment: .leading)
  }

  private func optionLabel(_ option: CardOption) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      LessonContent(markdown: option.markdown, face: .answer) {
        readyFragments.insert(.option(option.value))
      }
      if let description = option.description {
        LessonContent(markdown: description, face: .answer) {
          readyFragments.insert(.description(option.value))
        }
      }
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
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        FieldLabel("Confidence")
        Text("\(QuestionCard.confidenceStops[Int(card.confidencePosition)])%")
          .font(.system(size: 14, weight: .medium))
          .monospacedDigit()
      }
      Slider(value: $card.confidencePosition, in: 0...5, step: 1) {
        Text("Confidence")
      }
      .labelsHidden()
      .tint(Color(nsColor: .textColor))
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

/// A learner field's persistent label: DESIGN.md's 14 pt label rung in the quiet colour.
struct FieldLabel: View {
  let text: LocalizedStringKey

  init(_ text: LocalizedStringKey) {
    self.text = text
  }

  var body: some View {
    Text(text).font(.system(size: 14)).foregroundStyle(.secondary)
  }
}
