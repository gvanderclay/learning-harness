import Connection

struct SessionState {
  var lab: String?
  var title: String?
  var history: [ConversationItem] = []
  var revision = 0
  var isRunning = false
  var recovery: SessionRecovery = .none
  var continuation: TurnID? { recovery.continuation }
  var mode: SessionMode = .assessmentOnly
  var progress = ""
  var writingQuestion = false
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

  /// The probe has concluded (the saved assessment exists).
  var probeConcluded: Bool { phase != .probe }

  /// Legacy selected-lab probes end here. Learning sessions continue with the teacher.
  var assessmentOnly: Bool { mode == .assessmentOnly && probeConcluded }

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
      mode = snapshot.mode
      snapshotPhase = snapshot.phase
      concluded = false
      history = []
      for item in snapshot.history { upsert(item) }
      standing = snapshot.standing.map { ($0, history.compactMap(\.tag).count) }
      revision = snapshot.revision
      recovery = snapshot.recovery
      progress = ""
      progressMessage = nil
      writingQuestion = false
      initialized = false
    case .started(let id):
      // A new turn while busy continues the busy state (the automatic teacher handoff).
      isRunning = true
      turn = id
      recovery = .none
      progress = ""
      progressMessage = nil
      initialized = true
      lifecycle += 1
    case .ended(let revision, let continuation, let recovery, let phase, let standing):
      isRunning = false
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
      if replace || progressMessage != message { progress = text } else { progress += text }
      progressMessage = message
    case .writingQuestion(_, let name):
      writingQuestion = ["probe", "recall", "quiz", "explain", "ask_user_question"].contains(name)
    case .saved(let revision, let item):
      guard revision >= self.revision else { return }
      self.revision = revision
      upsert(item)
      if item.id == progressMessage {
        progress = ""
        progressMessage = nil
      }
    case .question(let question, let tag):
      if !history.contains(where: { $0.id == question.id.value }) {
        upsert(.question(id: question.id, content: question, answer: nil, reveal: nil, tag: tag))
      }
      writingQuestion = false
    case .teacherReady(let marker, let assessment):
      concluded = true
      recovery = .none
      upsert(.handoff(id: marker, assessment: assessment))
    case .failed: break
    case .connectionInterrupted:
      initialized = false
    }
  }

  private mutating func upsert(_ item: ConversationItem) {
    if case .handoff = item { concluded = true }
    if let index = history.firstIndex(where: { $0.id == item.id }) {
      history[index] = item
    } else {
      history.append(item)
    }
  }
}

extension ConversationItem {
  var tag: TeachingTag? {
    if case .question(_, _, _, _, let tag) = self { tag } else { nil }
  }
}
