import Foundation

extension QuestionCard {
  /// Only authoritative results enter history. Pending questions remain native.
  public func documentSection(id: String) -> LessonSection? {
    guard let result else { return nil }
    var blocks = [LessonBlock(.markdown, content.text)]
    if let details = content.details { blocks.append(.init(.markdown, details)) }

    // The learner's own words (thinking, typed answers, Other) render as typed, as
    // LearnHarness `components/answered-card.tsx` and `thinking-block.tsx` do.
    // Keep the two thinking channels distinct and in their original chronology.
    if let reading = result.readingThinking {
      blocks.append(.init(.thinking, "Your thinking while reading",
                          children: [.init(.plain, reading)]))
    }

    func label(_ value: String) -> LessonBlock {
      .init(.markdown, content.options.first { $0.value == value }?.markdown ?? value)
    }
    func thinking(_ text: String?) -> [LessonBlock] {
      guard let text else { return [] }
      return [.init(.thinking, "Your thinking", children: [.init(.plain, text)])]
    }
    func options(selected: [String], correct: [String]? = nil) -> [LessonBlock] {
      // Preserve the backend's displayed order, including historical values whose
      // label is no longer available. Never infer correctness from the row order.
      let known = Set(content.options.map(\.value))
      var rows = content.options.map { option -> LessonBlock in
        let chosen = selected.contains(option.value)
        let state: LessonBlock.State?
        if let correct {
          state = correct.contains(option.value)
            ? (chosen ? .selectedCorrect : .correct)
            : (chosen ? .selectedIncorrect : nil)
        } else {
          state = chosen ? .selected : nil
        }
        var children = [LessonBlock(.markdown, option.markdown)]
        if let description = option.description {
          children.append(.init(.markdown, description))
        }
        return .init(.option, "", children: children, state: state)
      }
      rows += selected.filter { !known.contains($0) }.map { value in
        .init(.option, "", children: [label(value)],
              state: correct.map { $0.contains(value) ? .selectedCorrect : .selectedIncorrect }
                ?? .selected)
      }
      return rows
    }

    switch result {
    case .skipped:
      blocks.append(.init(.label, "Skipped"))
    case .probe(let selected, let dontKnow, let correct, let values, let explanation,
                let confidence, let thought, _):
      var response = options(selected: selected, correct: values)
      if dontKnow {
        response.append(.init(.option, "", children: [.init(.markdown, "I don't know")],
                              state: .selected))
      }
      if let confidence, !dontKnow {
        response.append(.init(.label, "Confidence \(confidence)%"))
      }
      response += thinking(thought)
      blocks.append(.init(.response, "Your answer", children: response,
                          state: dontKnow ? .dontKnow : (correct ? .correct : .incorrect)))
      blocks.append(.init(.disclosure, "Why", children:
        [.init(.subheading, "Correct answer")] + values.map(label)
          + [.init(.markdown, explanation)]))
    case .recall(let answer, let committed, let thought, _):
      blocks.append(.init(.response, "Your answer",
                          children: [.init(.plain, answer)] + thinking(thought)))
      blocks.append(.init(.disclosure, "Tutor's committed answer",
                          children: [.init(.markdown, committed)]))
    case .ask(let selected, let text, let other, let thought, _):
      var response = options(selected: selected)
      if let text { response.append(.init(.plain, text)) }
      if let other {
        response.append(.init(.option, "", children: [.init(.plain, other)], state: .selected))
      }
      response += thinking(thought)
      blocks.append(.init(.response, "Your answer", children: response))
    }

    let name = role.label ?? {
      switch content {
      case .probe: "Probe"
      case .recall: "Recall"
      case .ask: "Question"
      }
    }()
    return LessonSection(id: id, blocks: [.init(.review, name, children: blocks)],
                         expanded: explanationExpanded)
  }
}
