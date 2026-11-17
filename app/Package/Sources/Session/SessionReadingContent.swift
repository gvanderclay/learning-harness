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
    expandedDisclosures: Set<String> = [], allowReview: Bool = false,
    outsideLessonMaterial: Bool = false
  ) {
    var sections: [LessonSection] = []
    var practicing = false
    /// Reads with no tutor prose between them, gathered into the section that ends `sections`.
    var reads: (first: String, sources: [SourceRead])?
    let latestMap = entries.last { if case .plan = $0.content { true } else { false } }?.id
    for entry in entries {
      if case .sourceRead(let source) = entry.content {
        let group = reads.map { (first: $0.first, sources: $0.sources + [source]) }
          ?? (first: entry.id, sources: [source])
        if reads != nil { sections.removeLast() }
        reads = group
        sections.append(Self.sourceSection(
          id: group.first, group.sources, expanded: expandedDisclosures.contains(group.first),
          outsideLessonMaterial: outsideLessonMaterial))
        continue
      }
      reads = nil
      switch entry.content {
      case .text(let author, let markdown, let failed):
        if author == .tutor && failed
          && markdown.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
          sections.append(.init(id: entry.id, blocks: [.init(.label, "Reply didn't finish")],
                                author: .tutor))
          continue
        }
        // Tool-only replies can save whitespace prose. Do not create an empty turn
        // (formerly a trailing Tutor label); failed empty replies retain their recovery marker.
        if author == .tutor && markdown.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
          continue
        }
        // The learner's own words render as typed (LearnHarness `components/chat.tsx`).
        var blocks: [LessonBlock] = author == .learner
          ?
          (practicing ? [.init(.thinking, "Your thinking", children: [.init(.plain, markdown)])] :
            [.init(.plain, markdown)])
          : [.init(.markdown, markdown)]
        if failed { blocks.append(.init(.label, "Incomplete reply")) }
        sections.append(.init(id: entry.id, blocks: blocks,
                              author: author == .learner ? .learner : .tutor))
      case .practiceProblem(let statement):
        practicing = true
        sections.append(.init(id: entry.id, blocks: [.init(.review, "Problem", children: [
          .init(.markdown, statement)
        ])]))
      case .practiceConclusion(let conclusion):
        practicing = false
        let metadata = "Mode: \(conclusion.mode)\nTargets: \(conclusion.targets.joined(separator: ", "))\nHint rung: \(conclusion.rung ?? "none")\nMiss: \(conclusion.missClass ?? "none")\nRetest: \(conclusion.retest ? "yes" : "no")"
        sections.append(.init(
          id: entry.id,
          blocks: [.init(.review, "Concluded · " + conclusion.outcomeLabel, children: [
            .init(.markdown, conclusion.verdict),
            .init(.subheading, "Model solution"),
            .init(.markdown, conclusion.solution),
            .init(.disclosure, "Metadata", children: [.init(.plain, metadata)])
          ])],
          expanded: expandedDisclosures.contains(entry.id)))
      case .question(let card):
        if let section = card.documentSection(id: entry.id) {
          if allowReview, card.role != .predict, case .probe = card.content,
             case .probe? = card.result {
            sections.append(.init(id: section.id,
                                  blocks: section.blocks + [.init(.reviewLater, card.id.value)],
                                  expanded: section.expanded))
          } else {
            sections.append(section)
          }
        }
      case .handoff(let assessment):
        sections.append(Self.assessmentSection(
          id: entry.id, assessment, expanded: expandedDisclosures.contains(entry.id)))
      case .plan(let map):
        sections.append(Self.mapSection(
          id: entry.id, map: map, latest: entry.id == latestMap, position: position,
          expanded: expandedDisclosures.contains(entry.id)))
      case .labMaterial(let material):
        sections.append(Self.materialSection(
          id: entry.id, material, expanded: expandedDisclosures.contains(entry.id)))
      case .figure(let svg, let notes):
        sections.append(.init(id: entry.id, blocks: svg.isEmpty
            ? [.init(.label, "Figure could not be created"), .init(.plain, notes)]
            : [.init(.figure, svg), .init(.label, "Figure"), .init(.plain, notes)]))
      case .interruptedTool(let text):
        sections.append(.init(id: entry.id, blocks: [.init(.label, text)]))
      case .sourceRead:
        break
      }
    }
    // Streamed prose becomes this message's saved section without changing its identity or
    // accessible authorship. A saved partial message may already own the ID; keep both visible then,
    // with an isolated fallback until the authoritative save consumes the progress.
    let progressID = progressMessage.flatMap { message in
      entries.contains(where: { $0.id == message }) ? nil : Self.savedSectionID(message)
    } ?? "progress"
    self.sections = sections.map {
      LessonSection(id: Self.savedSectionID($0.id), blocks: $0.blocks, expanded: $0.expanded,
                    author: $0.author)
    } + (progress.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? [] : [
      .init(id: progressID, blocks: [.init(.markdown, progress)], streaming: true, author: .tutor)
    ])
    pending = Self.firstPending(in: entries)
  }

  /// The learner gets a concise starting point; the teacher's full evidence remains inspectable.
  /// A saved assessment without the learner field retains its original presentation.
  private static func assessmentSection(
    id: String, _ assessment: Assessment, expanded: Bool
  ) -> LessonSection {
    var notes: [LessonBlock] = []
    for strand in assessment.strands {
      notes += [.init(.subheading, strand.name), .init(.markdown, strand.assessment)]
    }
    if let summary = assessment.summary { notes.append(.init(.markdown, summary)) }
    var blocks = [LessonBlock(.heading, "Your starting point")]
    if let learner = assessment.forLearner {
      blocks += [.init(.markdown, learner),
                 .init(.disclosure, "What the tutor was given", children: notes)]
    } else {
      blocks += notes
    }
    return LessonSection(id: id, blocks: blocks, expanded: expanded)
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

  /// One tutor reply's file and web reads: one disclosure row, then each step
  /// exactly as the tutor received it behind one disclosure. Each step's text is plain output,
  /// capped with its own Show all, never rendered as markdown. A course lesson hands over its
  /// material, so anything the tutor read with a tool came from outside it.
  static func sourceSection(
    id: String, _ sources: [SourceRead], expanded: Bool, outsideLessonMaterial: Bool = false
  ) -> LessonSection {
    let steps = sources.map(SourceStep.init)
    let web = sources.contains { [.webSearch, .webFetch].contains($0.tool) }
    let files = sources.contains { ![.webSearch, .webFetch].contains($0.tool) }
    let place = web
      ? (files ? "Looked through your files and the web" : "Looked on the web")
      : "Looked through your files"
    let summary = sources.count == 1 && [.pdf, .webFetch].contains(sources[0].tool)
      ? steps[0].title : "\(place) · \(steps.count) \(steps.count == 1 ? "step" : "steps")"
    // Keep one output block and its target label at a stable position for every step,
    // so a growing group never replaces the first step or loses its Show all state.
    let children = zip(steps, sources).map { step, source in
      LessonBlock(
        .output,
        source.text,
        children: [.init(.label, step.title)])
    }
    return LessonSection(id: id, blocks: [
      .init(.process, summary, children: children),
    ] + (outsideLessonMaterial ? [.init(.label, "Outside this lesson's material")] : []),
    expanded: expanded)
  }

  /// First unresolved card in saved order, regardless of reveal or submission state.
  /// Command gates can share this policy without constructing document sections.
  static func firstPending(in entries: [SessionModel.Entry]) -> QuestionCard? {
    for entry in entries {
      if case .question(let card) = entry.content, card.result == nil { return card }
    }
    return nil
  }

  private static func savedSectionID(_ entryID: String) -> String { "saved:" + entryID }

  enum DisclosureTarget {
    case sessionEntry(String)
    case question(QuestionCard)
  }

  /// Resolve logical entries, not rendered disclosures: latest maps and grouped source
  /// members retain setter eligibility. The unchanged web bridge validates actual DOM toggles.
  static func disclosureTarget(
    for sectionID: String, in entries: [SessionModel.Entry]
  ) -> DisclosureTarget? {
    guard let entry = entries.first(where: { savedSectionID($0.id) == sectionID }) else {
      return nil
    }
    switch entry.content {
    case .handoff, .plan, .labMaterial, .sourceRead, .practiceConclusion:
      return .sessionEntry(entry.id)
    case .question(let card) where card.result != nil:
      return .question(card)
    default:
      return nil
    }
  }
}

/// A readable label for one source step, from its saved target and optional page title. `find` and `grep`
/// save `"<pattern> in <path>"` (or the bare pattern); the path is split back out only when
/// what follows the last " in " looks like a path, otherwise the target is shown whole.
struct SourceStep {
  /// Lower-case verb phrase, e.g. "searched SDE-Roadmap for “cach”".
  let phrase: String
  var title: String { phrase.prefix(1).uppercased() + phrase.dropFirst() }

  init(_ source: SourceRead) {
    switch source.tool {
    case .webSearch:
      phrase = "searched the web for “\(source.target)”"
    case .webFetch:
      let title = source.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      phrase = "read \(title.isEmpty ? URL(string: source.target)?.host ?? source.target : title)"
    case .pdf:
      phrase = "PDF reader result for \(Self.file(source.target))"
    case .read:
      phrase = "read \(Self.file(source.target))"
    case .list:
      phrase = source.target == "Allowed folders"
        ? "listed your allowed folders" : "listed \(Self.folder(source.target))"
    case .find:
      let (pattern, place) = Self.split(source.target)
      phrase = ["*", "**", "**/*"].contains(pattern)
        ? "listed the files in \(place)"
        : "looked for files matching “\(pattern)” in \(place)"
    case .search:
      let (pattern, place) = Self.split(source.target)
      phrase = "searched \(place) for “\(pattern)”"
    }
  }

  private static func split(_ target: String) -> (pattern: String, place: String) {
    if let range = target.range(of: " in ", options: .backwards) {
      let path = String(target[range.upperBound...])
      if ["/", "~", "."].contains(where: path.hasPrefix) {
        return (String(target[..<range.lowerBound]), folder(path))
      }
    }
    return (target, "your allowed folders")
  }

  private static func components(_ path: String) -> [String] {
    path.split(separator: "/").map(String.init).filter { $0 != "." }
  }

  /// The last folder name; the home folder by name.
  private static func folder(_ path: String) -> String {
    let parts = components(path)
    guard let last = parts.last, last != "~" else { return "your home folder" }
    return last
  }

  /// The file name with its folder, enough to tell two README.md files apart.
  private static func file(_ path: String) -> String {
    let parts = components(path)
    guard let name = parts.last else { return path }
    guard parts.count > 1, let parent = parts.dropLast().last, parent != "~" else { return name }
    return "\(name) in \(parent)"
  }
}
