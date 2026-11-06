import Foundation

extension QuestionCard {
  /// Only authoritative results enter history. Pending questions remain native.
  public func documentSection(id: String) -> LessonSection? {
    guard let result else { return nil }
    var blocks: [LessonBlock] = []
    if let label = role.label { blocks.append(.init(.label, label)) }
    blocks.append(.init(.markdown, content.text))
    if let details = content.details { blocks.append(.init(.markdown, details)) }

    // Chronological: thoughts written while reading come before the answer itself.
    if let reading = result.readingThinking {
      blocks += [.init(.label, "Your thinking while reading"), .init(.markdown, reading)]
    }

    func label(_ value: String) -> LessonBlock {
      .init(.markdown, content.options.first { $0.value == value }?.markdown ?? value)
    }
    func thinking(_ text: String?) {
      guard let text else { return }
      blocks += [.init(.label, "Your thinking"), .init(.markdown, text)]
    }

    switch result {
    case .skipped:
      blocks.append(.init(.label, "Skipped"))
    case .probe(let selected, let dontKnow, let correct, let values, let explanation,
                let confidence, let thought, _):
      blocks.append(.init(.subheading,
                          dontKnow ? "I don't know" : (correct ? "Correct" : "Not correct")))
      if !selected.isEmpty {
        blocks.append(.init(.label, "Your answer"))
        blocks += selected.map(label)
      }
      if let confidence { blocks.append(.init(.label, "Confidence \(confidence)%")) }
      thinking(thought)
      blocks.append(.init(.disclosure, "Why", children:
        [.init(.subheading, "Correct answer")] + values.map(label) + [.init(.markdown,
                                                                            explanation)]))
    case .recall(let answer, let committed, let thought, _):
      blocks += [.init(.subheading, "Your answer"), .init(.markdown, answer)]
      thinking(thought)
      blocks.append(.init(.disclosure, "Tutor's committed answer",
                          children: [.init(.markdown, committed)]))
    case .ask(let selected, let text, let other, let thought, _):
      blocks.append(.init(.subheading, "Your answer"))
      blocks += selected.map(label)
      if let text { blocks.append(.init(.markdown, text)) }
      if let other { blocks.append(.init(.markdown, other)) }
      thinking(thought)
    }
    return LessonSection(id: id, blocks: blocks, expanded: explanationExpanded)
  }
}
