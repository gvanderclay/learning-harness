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
  @State private var choices = ChoicesCoordinator()
  @State private var thinkingSelection: TextSelection?
  @State private var checkHovered = false
  @State private var readyFragments: Set<Fragment> = []
  @FocusState private var thinkingFocused: Bool
  @FocusState private var answerFocused: Bool

  /// The native answer rows' size: DESIGN.md's 16 pt body, which tutor-authored option
  /// fragments match in system sans (`lesson.css` `.answer-text`).
  static let answerTextSize: CGFloat = 16

  private enum Fragment: Hashable {
    case stem, details, choices
  }

  private var expectedFragments: Set<Fragment> {
    var fragments: Set<Fragment> = [.stem]
    if card.content.details != nil { fragments.insert(.details) }
    if showsControls, !card.content.options.isEmpty { fragments.insert(.choices) }
    return fragments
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
      // (`QuestionCardDocument`). Only the open list has an interactive HTML fragment.
      if showsControls {
        answerControls
          .disabled(card.submissionPending || choices.flushing)
        if let error = card.error {
          Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
        }
        HStack(spacing: 8) {
          Button("Submit answer") { sendAnswer() }
            .buttonStyle(QuestionActionStyle(prominent: true))
            .disabled(!card.canSubmit || choices.flushing)
          Button("Skip question") { submissionTask.start { await submit(.skip) } }
            .buttonStyle(QuestionActionStyle())
            .disabled(card.submissionPending || choices.flushing)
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
        QuestionChoices(card: card, bridge: choices, disabled: pending,
                        onReady: { readyFragments.insert(.choices) },
                        onSubmit: { sendAnswer() })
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
      .onSubmit { if card.canSubmit { sendAnswer() } }
      // AppKit does not route modified Return through a vertical field's onSubmit.
      .onKeyPress(.return, phases: [.down, .repeat]) { press in
        guard !press.modifiers.isDisjoint(with: [.command, .control]) else { return .ignored }
        if press.phase == .down, card.canSubmit { sendAnswer() }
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
      .onSubmit { if card.canSubmit { sendAnswer() } }
      .onKeyPress(.return, phases: [.down, .repeat]) { press in
        guard !press.modifiers.isDisjoint(with: [.command, .control]) else { return .ignored }
        if press.phase == .down, card.canSubmit { sendAnswer() }
        return .handled
      }
    }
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

  /// All answer paths (button, native fields, HTML Other) use this barrier.
  private func sendAnswer() {
    guard !choices.flushing else { return }
    submissionTask.start {
      if !card.content.options.isEmpty {
        guard await choices.flush(card) else { return }
      }
      defer { choices.finishFlush(for: card) }
      guard !Task.isCancelled, card.canSubmit else { return }
      await submit(card.submission())
    }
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
