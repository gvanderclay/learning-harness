import Questions

/// A snapshot of presentation, not a second owner of cards or command state.
@MainActor
struct SessionReadingContent {
  let sections: [LessonSection]
  let pending: QuestionCard?

  init(entries: [SessionModel.Entry], progress: String) {
    var sections: [LessonSection] = []
    var pending: QuestionCard?
    for entry in entries {
      switch entry.content {
      case .text(let author, let markdown, let failed):
        var blocks = [LessonBlock(.label, author == .learner ? "You" : "Tutor"),
                      .init(.markdown, markdown)]
        if failed { blocks.append(.init(.label, "Interrupted reply")) }
        sections.append(.init(id: entry.id, blocks: blocks))
      case .question(let card):
        if let section = card.documentSection(id: entry.id) {
          sections.append(section)
        } else if pending == nil {
          pending = card
        }
      case .handoff(let assessment):
        var blocks = [LessonBlock(.heading, "Your starting point")]
        for strand in assessment.strands {
          blocks += [.init(.subheading, strand.name), .init(.markdown, strand.assessment)]
        }
        if let summary = assessment.summary { blocks.append(.init(.markdown, summary)) }
        sections.append(.init(id: entry.id, blocks: blocks))
      case .interruptedTool(let text):
        sections.append(.init(id: entry.id, blocks: [.init(.label, text)]))
      }
    }
    // Prefix IDs by their role so transient content cannot collide with saved IDs.
    self.sections = sections.map {
      LessonSection(id: "saved:" + $0.id, blocks: $0.blocks, expanded: $0.expanded)
    } + (progress.isEmpty ? [] : [.init(id: "progress", blocks: [.init(.markdown, progress)])])
    self.pending = pending
  }

  static func setDisclosure(_ id: String, expanded: Bool, entries: [SessionModel.Entry]) {
    guard let entry = entries.first(where: { "saved:" + $0.id == id }),
          case .question(let card) = entry.content, card.result != nil else { return }
    card.explanationExpanded = expanded
  }
}
