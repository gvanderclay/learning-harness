import API
import Foundation

enum WireMapping {
  static func question(_ value: Components.Schemas.Question) throws -> QuestionPresentation {
    switch (value.value1, value.value2, value.value3) {
    case (.some(let q), nil, nil):
      return .probe(
        id: QuestionID(q.id), text: q.text, details: q.details,
        choices: q.options.map { Choice(value: $0.value, label: $0.label) },
        multiSelect: q.multiSelect
      )
    case (nil, .some(let q), nil):
      return .recall(id: QuestionID(q.id), text: q.text, details: q.details)
    case (nil, nil, .some(let q)):
      return .ask(
        id: QuestionID(q.id), text: q.text, details: q.details,
        choices: q.options.map {
          Choice(value: $0.value, label: $0.label, description: $0.description)
        },
        multiSelect: q.multiSelect
      )
    default: throw ConnectionFailure.invalidResponse
    }
  }

  static func answer(_ value: Components.Schemas.Answer) throws -> AnswerPresentation {
    switch (value.value1, value.value2, value.value3, value.value4) {
    case (.some, nil, nil, nil): return .skipped
    case (nil, .some(let a), nil, nil):
      if let confidence = a.confidence, !confidence.isFinite || confidence < 0 || confidence > 100 {
        throw ConnectionFailure.invalidResponse
      }
      return .probe(
        values: a.values, dontKnow: a.dontKnow, confidence: a.confidence.map { Int($0) },
        correct: a.correct, thinking: a.thinking
      )
    case (nil, nil, .some(let a), nil): return .recall(text: a.text, thinking: a.thinking)
    case (nil, nil, nil, .some(let a)):
      return .ask(values: a.values, text: a.text, other: a.other, thinking: a.thinking)
    default: throw ConnectionFailure.invalidResponse
    }
  }

  static func reveal(_ value: Components.Schemas.Reveal) throws -> RevealPresentation {
    switch (value.value1, value.value2, value.value3) {
    case (.some, nil, nil): return .none
    case (nil, .some(let r), nil):
      return .probe(correctValues: r.correctValues, explanation: r.explanation)
    case (nil, nil, .some(let r)): return .recall(committedAnswer: r.committedAnswer)
    default: throw ConnectionFailure.invalidResponse
    }
  }

  static func assessment(_ value: Components.Schemas.Assessment) -> Assessment {
    Assessment(
      strands: value.strands.map { .init(name: $0.strand, assessment: $0.assessment) },
      summary: value.summary
    )
  }

  static func item(_ value: Components.Schemas.HistoryItem) throws -> ConversationItem {
    switch (value.value1, value.value2, value.value3, value.value4) {
    case (.some(let t), nil, nil, nil):
      let author: ConversationItem.Author
      switch (t.author.value1, t.author.value2) {
      case (.some, nil): author = .learner
      case (nil, .some): author = .tutor
      default: throw ConnectionFailure.invalidResponse
      }
      return .text(id: t.id, author: author, text: t.text, failed: t.failed)
    case (nil, .some(let q), nil, nil):
      let content = try question(q.question)
      guard content.id.value == q.id else { throw ConnectionFailure.invalidResponse }
      let answer = try q.answer.map(Self.answer)
      let reveal = try q.reveal.map(Self.reveal)
      switch (content, answer, reveal) {
      case (_, nil, nil), (_, .skipped?, nil), (_, .skipped?, .none?),
           (.probe, .probe?, .probe?), (.recall, .recall?, .recall?),
           (.ask, .ask?, nil), (.ask, .ask?, .none?):
        break
      default: throw ConnectionFailure.invalidResponse
      }
      return .question(id: QuestionID(q.id), content: content, answer: answer, reveal: reveal)
    case (nil, nil, .some(let h), nil):
      return .handoff(id: h.id, assessment: assessment(h.assessment))
    case (nil, nil, nil, .some(let t)):
      return .interruptedTool(id: t.id, name: t.name, text: t.text)
    default: throw ConnectionFailure.invalidResponse
    }
  }

  static func recovery(_ value: Components.Schemas.Recovery) throws -> SessionRecovery {
    switch (value.value1, value.value2, value.value3, value.value4) {
    case (.some, nil, nil, nil): return .none
    case (nil, .some(let r), nil, nil): return .interrupted(TurnID(r.turnId))
    case (nil, nil, .some(let r), nil): return .failed(TurnID(r.turnId))
    case (nil, nil, nil, .some(let r)): return .aborted(TurnID(r.turnId))
    default: throw ConnectionFailure.invalidResponse
    }
  }

  static func snapshot(_ value: Components.Schemas.Snapshot) throws -> SessionSnapshot {
    let phase: SessionSnapshot.Phase
    switch (value.phase.value1, value.phase.value2) {
    case (.some, nil): phase = .probe
    case (nil, .some): phase = .plan
    default: throw ConnectionFailure.invalidResponse
    }
    return SessionSnapshot(
      id: SessionID(value.id), lab: value.lab, revision: value.revision,
      history: try value.history.map(item), phase: phase, continuation: nil,
      recovery: try recovery(value.recovery), title: value.title
    )
  }

  static func update(_ value: Components.Schemas.StreamEvent) throws -> SessionUpdate {
    switch value {
    case .snapshot(let e): return .restored(try snapshot(e.snapshot))
    case .agent_start(let e): return .started(TurnID(e.turnId))
    case .agent_end(let e):
      return .ended(revision: e.revision, continuation: nil, recovery: try recovery(e.recovery))
    case .error(let e): return .failed(message: e.message)
    case .message_end(let e): return .saved(revision: e.revision, item: try item(e.item))
    case .question(let e): return .question(try question(e.question))
    case .teacher_ready(let e):
      return .teacherReady(marker: e.markerId, assessment: assessment(e.assessment))
    case .text_delta(let e):
      return .progress(
        turn: TurnID(e.turnId), message: e.messageId, text: e.text, replace: e.mode.value2 != nil
      )
    case .tool_call_start(let e): return .writingQuestion(occurrence: e.occurrence, name: e.name)
    }
  }

  static func action(_ value: SessionAction) -> Components.Schemas.Command.actionPayload {
    switch value {
    case .message(let text): return .init(value1: .init(kind: .message, text: text))
    case .answer(let question, let input):
      let answer: Components.Schemas.AnswerInput
      switch input {
      case .skip: answer = .init(value1: .init(kind: .skip))
      case .submit(
        let values, let dontKnow, let text, let other, let confidence, let thinking, let reading
      ):
        answer = .init(
          value2: .init(
            confidence: confidence.map(Double.init), dontKnow: dontKnow,
            kind: .submit, other: other, text: text, thinking: thinking,
            thinkingWhileReading: reading, values: values
          )
        )
      }
      return .init(value2: .init(answer: answer, kind: .answer, question: question.value))
    case .continueInterrupted: return .init(value3: .init(kind: ._continue))
    }
  }
}
