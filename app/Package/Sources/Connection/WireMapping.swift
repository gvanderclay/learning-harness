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

  /// A teacher question's plan node and role. Only graded and recall questions carry one.
  static func tag(_ value: Components.Schemas.Question) throws -> TeachingTag? {
    let wire: Components.Schemas.TeachingTag
    switch (value.value1, value.value2, value.value3) {
    case (.some(let q), nil, nil):
      guard let tag = q.tag else { return nil }
      wire = tag
    case (nil, .some(let q), nil):
      guard let tag = q.tag else { return nil }
      wire = tag
    case (nil, nil, .some): return nil
    default: throw ConnectionFailure.invalidResponse
    }
    guard !wire.nodeId.isEmpty else { throw ConnectionFailure.invalidResponse }
    switch (wire._type.value1, wire._type.value2) {
    case (.some, nil): return TeachingTag(nodeID: wire.nodeId, kind: .predict)
    case (nil, .some): return TeachingTag(nodeID: wire.nodeId, kind: .check)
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
        correct: a.correct, thinking: a.thinking, readingThinking: a.thinkingWhileReading
      )
    case (nil, nil, .some(let a), nil):
      return .recall(text: a.text, thinking: a.thinking, readingThinking: a.thinkingWhileReading)
    case (nil, nil, nil, .some(let a)):
      return .ask(
        values: a.values, text: a.text, other: a.other, thinking: a.thinking,
        readingThinking: a.thinkingWhileReading
      )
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
      summary: value.summary,
      forLearner: value.forLearner
    )
  }

  static func item(_ value: Components.Schemas.HistoryItem) throws -> ConversationItem {
    if let problem = value.value8 {
      return .practiceProblem(id: problem.id, statement: problem.statement)
    }
    if let conclusion = value.value9 {
      return .practiceConclusion(id: conclusion.id, conclusion: .init(
        problemID: conclusion.problemId, outcome: conclusion.outcome,
        verdict: conclusion.verdict, solution: conclusion.solution,
        mode: conclusion.mode, targets: conclusion.targets, rung: conclusion.rung,
        missClass: conclusion.missClass, retest: conclusion.retest
      ))
    }
    // Contract union order: value8/value9 are the practice items handled above; value10 is a figure.
    switch (
      value.value1, value.value2, value.value3, value.value4, value.value5, value.value6,
      value.value7, value.value10
    ) {
    case (.some(let t), nil, nil, nil, nil, nil, nil, nil):
      let author: ConversationItem.Author
      switch (t.author.value1, t.author.value2) {
      case (.some, nil): author = .learner
      case (nil, .some): author = .tutor
      default: throw ConnectionFailure.invalidResponse
      }
      return .text(id: t.id, author: author, text: t.text, failed: t.failed)
    case (nil, .some(let q), nil, nil, nil, nil, nil, nil):
      let content = try question(q.question)
      let tag = try Self.tag(q.question)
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
      return .question(
        id: QuestionID(q.id), content: content, answer: answer, reveal: reveal, tag: tag
      )
    case (nil, nil, .some(let h), nil, nil, nil, nil, nil):
      return .handoff(id: h.id, assessment: assessment(h.assessment))
    case (nil, nil, nil, .some(let t), nil, nil, nil, nil):
      return .interruptedTool(id: t.id, name: t.name, text: t.text)
    case (nil, nil, nil, nil, .some(let p), nil, nil, nil):
      return .plan(id: p.id, map: LearningMap(
        version: p.version,
        nodes: p.nodes.map { .init(id: $0.id, title: $0.title) },
        edges: p.edges.map { .init(from: $0.from, to: $0.to) }
      ))
    case (nil, nil, nil, nil, nil, .some(let m), nil, nil):
      let source: LabMaterial.Source
      switch (m.source.value1, m.source.value2) {
      case (.some, nil): source = .read
      case (nil, .some): source = .chosen
      default: throw ConnectionFailure.invalidResponse
      }
      return .labMaterial(
        id: m.id, material: LabMaterial(lab: m.lab, source: source, text: m.text)
      )
    case (nil, nil, nil, nil, nil, nil, .some(let r), nil):
      let tool: SourceRead.Tool
      switch (
        r.tool.value1, r.tool.value2, r.tool.value3, r.tool.value4, r.tool.value5,
        r.tool.value6, r.tool.value7, r.tool.value8, r.tool.value9, r.tool.value10
      ) {
      case (.some, nil, nil, nil, nil, nil, nil, nil, nil, nil): tool = .read
      case (nil, .some, nil, nil, nil, nil, nil, nil, nil, nil): tool = .list
      case (nil, nil, .some, nil, nil, nil, nil, nil, nil, nil): tool = .find
      case (nil, nil, nil, .some, nil, nil, nil, nil, nil, nil): tool = .search
      case (nil, nil, nil, nil, .some, nil, nil, nil, nil, nil): tool = .pdf
      case (nil, nil, nil, nil, nil, .some, nil, nil, nil, nil): tool = .webSearch
      case (nil, nil, nil, nil, nil, nil, .some, nil, nil, nil): tool = .webFetch
      case (nil, nil, nil, nil, nil, nil, nil, .some, nil, nil): tool = .list
      case (nil, nil, nil, nil, nil, nil, nil, nil, .some, nil): tool = .read
      case (nil, nil, nil, nil, nil, nil, nil, nil, nil, .some): tool = .pdf
      default: throw ConnectionFailure.invalidResponse
      }
      return .sourceRead(id: r.id, source: SourceRead(
        tool: tool, target: r.target, text: r.text, title: r.title
      ))
    case (nil, nil, nil, nil, nil, nil, nil, .some(let figure)):
      return .figure(id: figure.id, svg: figure.svg, notes: figure.notes)
    default: throw ConnectionFailure.invalidResponse
    }
  }

  static func allowedFolders(
    _ value: Components.Schemas.AllowedFolders
  ) throws -> AllowedFolders {
    AllowedFolders(
      folders: try value.folders.map { folder in
        let status: AllowedFolders.Folder.Status
        switch (folder.status.value1, folder.status.value2, folder.status.value3) {
        case (.some, nil, nil): status = .available
        case (nil, .some, nil): status = .unavailable
        case (nil, nil, .some): status = .protected
        default: throw ConnectionFailure.invalidResponse
        }
        return .init(path: folder.path, status: status)
      },
      problem: value.problem
    )
  }

  static func pdfModel(_ value: Components.Schemas.PdfModel) throws -> PdfModelStatus {
    let state: PdfModelStatus.State
    switch (
      value.state.value1,
      value.state.value2,
      value.state.value3,
      value.state.value4,
      value.state.value5,
      value.state.value6
    ) {
    case (.some, nil, nil, nil, nil, nil): state = .missing
    case (nil, .some, nil, nil, nil, nil): state = .verifying
    case (nil, nil, .some, nil, nil, nil): state = .downloading
    case (nil, nil, nil, .some, nil, nil): state = .ready
    case (nil, nil, nil, nil, .some, nil): state = .failed
    case (nil, nil, nil, nil, nil, .some): state = .cancelled
    default: throw ConnectionFailure.invalidResponse
    }
    return .init(model: .init(name: value.model.name, estimatedBytes: value.model.estimatedBytes,
                              repo: value.model.repo, revision: value.model.revision,
                              sha256: value.model.sha256),
                 state: state, operationID: value.operationId, error: value.error)
  }

  /// Authoritative location on the current map, not a mastery verdict.
  static func standing(_ value: Components.Schemas.PlanPosition) throws -> PlanStanding {
    guard !value.current.isEmpty else { throw ConnectionFailure.invalidResponse }
    return PlanStanding(
      mapID: value.current, position: value.position, visited: value.visited
    )
  }

  static func recovery(_ value: Components.Schemas.Recovery) throws -> SessionRecovery {
    switch (
      value.value1,
      value.value2,
      value.value3,
      value.value4,
      value.value5,
      value.value6,
      value.value7
    ) {
    case (.some, nil, nil, nil, nil, nil, nil): return .none
    case (nil, .some(let r), nil, nil, nil, nil, nil): return .interrupted(TurnID(r.turnId))
    case (nil, nil, .some(let r), nil, nil, nil, nil): return .failed(TurnID(r.turnId))
    case (nil, nil, nil, .some(let r), nil, nil, nil): return .aborted(TurnID(r.turnId))
    case (nil, nil, nil, nil, .some(let r), nil, nil): return .missing(TurnID(r.turnId))
    case (nil, nil, nil, nil, nil, .some(let r), nil): return .stalled(TurnID(r.turnId))
    case (nil, nil, nil, nil, nil, nil, .some): return .teacherPending
    default: throw ConnectionFailure.invalidResponse
    }
  }

  static func snapshot(_ value: Components.Schemas.Snapshot) throws -> SessionSnapshot {
    let phase: SessionSnapshot.Phase
    switch (value.phase.value1, value.phase.value2, value.phase.value3, value.phase.value4) {
    case (.some, nil, nil, nil): phase = .probe
    case (nil, .some, nil, nil): phase = .plan
    case (nil, nil, .some, nil): phase = .teach
    case (nil, nil, nil, .some): phase = .practice
    default: throw ConnectionFailure.invalidResponse
    }
    return SessionSnapshot(
      id: SessionID(value.id), lab: value.lab, revision: value.revision,
      history: try value.history.map(item), phase: phase, continuation: nil,
      recovery: try recovery(value.recovery), title: value.title,
      lesson: value.lesson.map {
        SessionLesson(course: CourseID($0.course), lesson: $0.lesson, number: $0.number,
                      title: $0.title, goal: $0.goal)
      },
      standing: try value.plan.map { try standing($0) },
      queuedSteers: (value.queuedSteers ?? []).map { QueuedSteer(id: $0.id, text: $0.text) }
    )
  }

  static func update(_ value: Components.Schemas.StreamEvent) throws -> SessionUpdate {
    switch value {
    case .snapshot(let e): return .restored(try snapshot(e.snapshot))
    case .agent_start(let e): return .started(TurnID(e.turnId))
    case .agent_end(let e):
      let phase: SessionSnapshot.Phase
      switch (e.phase.value1, e.phase.value2, e.phase.value3, e.phase.value4) {
      case (.some, nil, nil, nil): phase = .probe
      case (nil, .some, nil, nil): phase = .plan
      case (nil, nil, .some, nil): phase = .teach
      case (nil, nil, nil, .some): phase = .practice
      default: throw ConnectionFailure.invalidResponse
      }
      return .ended(
        revision: e.revision, continuation: nil, recovery: try recovery(e.recovery),
        phase: phase, standing: try e.plan.map { try standing($0) }
      )
    case .session_deleted: return .deleted
    case .error(let e): return .failed(message: e.message)
    case .message_end(let e): return .saved(revision: e.revision, item: try item(e.item))
    case .queued_steers(let e): return .queuedSteers(
        revision: e.revision,
        steers: e.steers.map { QueuedSteer(id: $0.id, text: $0.text) }
      )
    case .question(let e): return .question(try question(e.question), tag: try tag(e.question))
    case .text_delta(let e):
      return .progress(
        turn: TurnID(e.turnId), message: e.messageId, text: e.text, replace: e.mode.value2 != nil
      )
    case .tool_call_start(let e): return .writingQuestion(occurrence: e.occurrence, name: e.name)
    case .tool_call_end(let e): return .toolEnded(
        turn: TurnID(e.turnId), occurrence: e.occurrence, message: e.messageId, failed: e.failed
      )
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
    case .useLab(let lab): return .init(value4: .init(kind: .use_hyphen_lab, lab: lab))
    case .dismissSteer(let id): return .init(value5: .init(kind: .dismiss_hyphen_steer, steer: id))
    }
  }
}
