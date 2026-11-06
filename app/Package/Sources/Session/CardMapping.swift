import Connection
import Questions

enum CardMapping {
  static func content(_ question: QuestionPresentation) -> CardContent {
    switch question {
    case .probe(_, let text, let details, let choices, let multi):
      return .probe(text: text, details: details, options: choices.map(option), multiSelect: multi)
    case .recall(_, let text, let details): return .recall(text: text, details: details)
    case .ask(_, let text, let details, let choices, let multi):
      return .ask(text: text, details: details, options: choices.map(option), multiSelect: multi)
    }
  }

  static func role(_ tag: TeachingTag?) -> CardRole {
    switch tag?.kind {
    case .predict?: .predict
    case .check?: .check
    case nil: .none
    }
  }

  static func result(_ answer: AnswerPresentation?, reveal: RevealPresentation?) -> CardResult? {
    switch (answer, reveal) {
    case (nil, _): return nil
    case (.skipped?, _): return .skipped
    case (
      .probe(let values, let dontKnow, let confidence, let correct, let thinking, let reading)?,
      .probe(let correctValues, let explanation)?
    ):
      return .probe(
        selected: values, dontKnow: dontKnow, correct: correct, correctValues: correctValues,
        explanation: explanation, confidence: confidence, thinking: thinking,
        readingThinking: reading)
    case (.recall(let text, let thinking, let reading)?, .recall(let committed)?):
      return .recall(
        answer: text, committed: committed, thinking: thinking, readingThinking: reading)
    case (.ask(let values, let text, let other, let thinking, let reading)?, _):
      return .ask(
        selected: values, text: text, other: other, thinking: thinking, readingThinking: reading)
    default: return nil
    }
  }

  static func input(_ submission: CardSubmission) -> LearnerInput {
    switch submission {
    case .skip: return .skip
    case .answer(
      let values, let dontKnow, let text, let other, let confidence, let thinking, let reading):
      return .submit(
        values: values, dontKnow: dontKnow, text: text, other: other,
        confidence: confidence, thinking: thinking, thinkingWhileReading: reading)
    }
  }

  private static func option(_ choice: Choice) -> CardOption {
    CardOption(value: choice.value, markdown: choice.label, description: choice.description)
  }
}
