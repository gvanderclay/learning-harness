import Connection
import Foundation
import Questions

/// A snapshot of presentation, not a second owner of cards or command state.
@MainActor
struct SessionReadingContent {
  let sections: [LessonSection]
  let pending: QuestionCard?

  init(
    entries: [SessionModel.Entry], progress: String, progressMessage: String? = nil,
    position: LearningPosition = .none,
    expandedDisclosures: Set<String> = []
  ) {
    var sections: [LessonSection] = []
    var pending: QuestionCard?
    let latestMap = entries.last { if case .plan = $0.content { true } else { false } }?.id
    for entry in entries {
      switch entry.content {
      case .text(let author, let markdown, let failed):
        var blocks = [LessonBlock(.label, author == .learner ? "You" : "Tutor"),
                      .init(.markdown, markdown)]
        if failed { blocks.append(.init(.label, "Incomplete reply")) }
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
      case .plan(let map):
        sections.append(Self.mapSection(
          id: entry.id, map: map, latest: entry.id == latestMap, position: position,
          expanded: expandedDisclosures.contains(entry.id)))
      case .labMaterial(let material):
        sections.append(Self.materialSection(
          id: entry.id, material, expanded: expandedDisclosures.contains(entry.id)))
      case .sourceRead(let source):
        sections.append(Self.sourceSection(
          id: entry.id, source, expanded: expandedDisclosures.contains(entry.id)))
      case .interruptedTool(let text):
        sections.append(.init(id: entry.id, blocks: [.init(.label, text)]))
      }
    }
    // Streamed prose becomes this message's saved section without changing its identity or
    // Tutor label. A saved partial message may already own the ID; keep both visible then,
    // with an isolated fallback until the authoritative save consumes the progress.
    let progressID = progressMessage.flatMap { message in
      entries.contains(where: { $0.id == message }) ? nil : "saved:" + message
    } ?? "progress"
    self.sections = sections.map {
      LessonSection(id: "saved:" + $0.id, blocks: $0.blocks, expanded: $0.expanded)
    } + (progress.isEmpty ? [] : [.init(id: progressID, blocks: [
      .init(.label, "Tutor"), .init(.markdown, progress),
    ], streaming: true)])
    self.pending = pending
  }

  /// The latest map is always readable and shows where the conversation sits on it.
  /// Earlier versions stay in history behind a disclosure. Position is only where the
  /// tagged questions are, never a measure of what was learned.
  private static func mapSection(
    id: String, map: LearningMap, latest: Bool, position: LearningPosition, expanded: Bool
  ) -> LessonSection {
    if latest {
      var blocks = [
        LessonBlock(.heading, "Learning map"),
        .init(.markdown, LearningMapDiagram.fenced(map, current: position.current)),
      ]
      if let current = position.current,
         let title = map.nodes.first(where: { $0.id == current })?.title {
        blocks.append(.init(.label, "You are here: \(title)"))
      }
      return LessonSection(id: id, blocks: blocks)
    }
    return LessonSection(id: id, blocks: [
      .init(.label, "Earlier map"),
      .init(.disclosure, "Show earlier map", children: [
        .init(.markdown, LearningMapDiagram.fenced(map))
      ]),
    ], expanded: expanded)
  }

  /// What the tutor was actually given, inspectable behind a disclosure. A spec that was only
  /// read is reference material: it is not a lab choice and says so.
  private static func materialSection(
    id: String, _ material: LabMaterial, expanded: Bool
  ) -> LessonSection {
    let chosen = material.source == .chosen
    return LessonSection(id: id, blocks: [
      .init(.label, chosen
        ? "You chose the lab: \(material.lab)"
        :
        "The tutor read the \(material.lab) lab spec for reference. This does not choose the lab."),
      .init(.disclosure, chosen ? "Show what the tutor was given" : "Show the spec the tutor read",
            children: [.init(.markdown, material.text)]),
    ], expanded: expanded)
  }

  /// What the tutor read from the learner's allowed folders, exactly as it received it, behind
  /// a disclosure. Verbatim text, so file contents are never rendered as markdown.
  private static func sourceSection(
    id: String, _ source: SourceRead, expanded: Bool
  ) -> LessonSection {
    let label = switch source.tool {
    case .read: "The tutor read \(source.target)"
    case .list: "The tutor listed \(source.target)"
    case .find: "The tutor looked for files: \(source.target)"
    case .search: "The tutor searched your files for \(source.target)"
    }
    return LessonSection(id: id, blocks: [
      .init(.label, label),
      .init(.disclosure, "Show what the tutor read", children: [
        .init(.markdown, Self.verbatim(source.text))
      ]),
    ], expanded: expanded)
  }

  /// A fenced block longer than any backtick run in the text, so nothing escapes it.
  static func verbatim(_ text: String) -> String {
    var longest = 0
    var run = 0
    for character in text {
      run = character == "`" ? run + 1 : 0
      longest = max(longest, run)
    }
    let fence = String(repeating: "`", count: max(3, longest + 1))
    return "\(fence)text\n\(text)\n\(fence)"
  }

  static func setDisclosure(_ id: String, expanded: Bool, entries: [SessionModel.Entry]) {
    guard let entry = entries.first(where: { "saved:" + $0.id == id }),
          case .question(let card) = entry.content, card.result != nil else { return }
    card.explanationExpanded = expanded
  }
}
