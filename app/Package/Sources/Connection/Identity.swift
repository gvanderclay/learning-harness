extension QuestionPresentation {
  public var id: QuestionID {
    switch self {
    case .probe(let id, _, _, _, _), .recall(let id, _, _), .ask(let id, _, _, _, _): id
    }
  }
}

extension ConversationItem {
  public var id: String {
    switch self {
    case .text(let id, _, _, _), .handoff(let id, _), .plan(let id, _),
         .labMaterial(let id, _), .sourceRead(let id, _), .interruptedTool(let id, _, _),
         .practiceProblem(
           let id,
           _
         ), .practiceConclusion(let id, _): id
    case .question(let id, _, _, _, _): id.value
    }
  }
}
