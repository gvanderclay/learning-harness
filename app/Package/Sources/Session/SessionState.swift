import Connection

struct SessionState {
  var lab: String?
  var title: String?
  /// Set only for a built-course lesson's attempt; it never appears in typed-goal entry.
  var lesson: SessionLesson?
  private(set) var history: [ConversationItem] = []
  private var historyIndex: [String: Int] = [:]
  var queuedSteers: [QueuedSteer] = []
  var revision = 0
  var isRunning = false
  var recovery: SessionRecovery = .none
  var continuation: TurnID? { recovery.continuation }
  var progress = ""
  var writingQuestion = false
  private(set) var streamingText = false
  private var sourceReads: [String: String] = [:]
  // Exact completions precede visible deliveries. Do not let the legacy by-kind
  // history fallback finish another active occurrence for that same saved result.
  private var completedReadResults: Set<String> = []
  var readingSources: Bool { !sourceReads.isEmpty }
  var sourceReadingStatus: String? {
    // A mixed batch keeps a deterministic web-specific line until those calls finish.
    if sourceReads.values.contains("web_fetch") { return "Reading a web page…" }
    if sourceReads.values.contains("web_search") { return "Searching the web…" }
    return readingSources ? "Reading your files…" : nil
  }
  var initialized = false
  var lifecycle = 0
  private var snapshotPhase: SessionSnapshot.Phase = .probe
  /// The backend's reckoning when it was last sent, valid only while nothing newer has
  /// changed the map or added a tagged card (see `position`).
  private var standing: (value: PlanStanding, taggedCards: Int)?
  private var concluded = false
  private var turn: TurnID?
  private(set) var progressMessage: String?

  /// The saved phase, advanced by tagged questions and authoritative settled phase metadata.
  var phase: SessionSnapshot.Phase {
    if history.contains(where: { $0.tag != nil }) { return .teach }
    if concluded || snapshotPhase != .probe { return max(snapshotPhase, .plan) }
    return .probe
  }

  /// The latest saved map, if any, with its history ID.
  private var latestPlan: (id: String, map: LearningMap)? {
    for item in history.reversed() { if case .plan(let id, let map) = item { return (id, map) } }
    return nil
  }

  var currentMap: LearningMap? { latestPlan?.map }

  /// Where the conversation sits on the latest map. The backend counts every tagged call,
  /// including ones that never became a valid card, so its standing wins until the map or the
  /// tagged cards change; then the saved cards are the fresher evidence until the next settle.
  var position: LearningPosition {
    guard let latest = latestPlan else { return .none }
    let tags = history.compactMap(\.tag)
    if let standing, standing.value.mapID == latest.id, standing.taggedCards == tags.count {
      let known = Set(latest.map.nodes.map(\.id))
      if standing.value.position.map(known.contains) ?? true {
        return LearningPosition(
          current: standing.value.position,
          visited: standing.value.visited.filter(known.contains)
        )
      }
    }
    return LearningPosition(map: latest.map, tags: tags)
  }

  mutating func apply(_ update: SessionUpdate) {
    switch update {
    case .restored(let snapshot):
      lab = snapshot.lab
      title = snapshot.title
      lesson = snapshot.lesson
      snapshotPhase = snapshot.phase
      concluded = false
      queuedSteers = snapshot.queuedSteers
      history = []
      historyIndex = [:]
      for item in snapshot.history { upsert(item) }
      standing = snapshot.standing.map { ($0, history.compactMap(\.tag).count) }
      revision = snapshot.revision
      recovery = snapshot.recovery
      progress = ""
      progressMessage = nil
      writingQuestion = false
      clearWorkingActivity()
      initialized = false
    case .started(let id):
      // A new turn while busy continues the busy state (the automatic teacher handoff).
      isRunning = true
      clearWorkingActivity()
      turn = id
      recovery = .none
      progress = ""
      progressMessage = nil
      initialized = true
      lifecycle += 1
    case .ended(let revision, let continuation, let recovery, let phase, let standing):
      isRunning = false
      clearWorkingActivity()
      if let phase { snapshotPhase = max(snapshotPhase, phase) }
      self.standing = standing.map { ($0, history.compactMap(\.tag).count) }
      turn = nil
      self.revision = max(self.revision, revision)
      self.recovery = recovery == .none ? continuation
        .map(SessionRecovery.interrupted) ?? .none : recovery
      progress = ""
      progressMessage = nil
      writingQuestion = false
      initialized = true
      lifecycle += 1
    case .progress(let id, let message, let text, let replace):
      guard turn == id else { return }
      clearWorkingActivity()
      if replace || progressMessage != message { progress = text } else { progress += text }
      progressMessage = message
      streamingText = progress.contains { !$0.isWhitespace }
    case .writingQuestion(let occurrence, let name):
      streamingText = false
      if isRunning && ["read", "pdf", "web_search", "web_fetch"].contains(name) {
        sourceReads[occurrence] = name
      } else {
        clearWorkingActivity()
      }
      writingQuestion = ["probe", "recall", "quiz", "explain", "ask_user_question", "problem"]
        .contains(name)
    case .toolEnded(let id, let occurrence, let message, _):
      guard turn == id else { return }
      // An earlier clearing gate may already have forgotten this occurrence.
      // Its later history delivery still must not finish newer work of the same kind.
      completedReadResults.insert(message)
      sourceReads.removeValue(forKey: occurrence)
    case .saved(let revision, let item):
      guard revision >= self.revision else { return }
      self.revision = revision
      if historyIndex[item.id] == nil, completedReadResults.remove(item.id) == nil {
        switch item {
        case .sourceRead(_, let source):
          if source.tool == .read { finishSourceRead("read") }
          if source.tool == .pdf { finishSourceRead("pdf") }
          if source.tool == .webSearch { finishSourceRead("web_search") }
          if source.tool == .webFetch { finishSourceRead("web_fetch") }
        case .interruptedTool(_, let name, _): finishSourceRead(name)
        default: break
        }
      }
      upsert(item)
      if item.id == progressMessage {
        streamingText = false
        progress = ""
        progressMessage = nil
      }
    case .queuedSteers(let revision, let steers):
      guard revision >= self.revision else { return }
      self.revision = revision
      queuedSteers = steers.filter { steer in !history.contains { $0.id == steer.id } }
    case .question(let question, let tag):
      if historyIndex[question.id.value] == nil {
        upsert(.question(id: question.id, content: question, answer: nil, reveal: nil, tag: tag))
      }
      writingQuestion = false
    case .failed: clearWorkingActivity()
    case .deleted, .connectionInterrupted:
      clearWorkingActivity()
      initialized = false
    }
  }

  mutating func clearWorkingActivity() {
    sourceReads.removeAll()
    completedReadResults.removeAll()
    streamingText = false
  }

  private mutating func finishSourceRead(_ name: String) {
    if let occurrence = sourceReads.first(where: { $0.value == name })?.key {
      sourceReads.removeValue(forKey: occurrence)
    }
  }

  private mutating func upsert(_ item: ConversationItem) {
    queuedSteers.removeAll { $0.id == item.id }
    if case .handoff = item { concluded = true }
    if let index = historyIndex[item.id] {
      history[index] = item
    } else {
      historyIndex[item.id] = history.count
      history.append(item)
    }
  }
}

extension ConversationItem {
  var tag: TeachingTag? {
    if case .question(_, _, _, _, let tag) = self { tag } else { nil }
  }
}
