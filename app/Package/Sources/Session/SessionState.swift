import Connection

struct SessionState {
  var lab: String?
  var title: String?
  var history: [ConversationItem] = []
  var revision = 0
  var isRunning = false
  var recovery: SessionRecovery = .none
  var continuation: TurnID? { recovery.continuation }
  var teacherReady = false
  var progress = ""
  var writingQuestion = false
  var initialized = false
  var lifecycle = 0
  private var turn: TurnID?
  private var progressMessage: String?

  mutating func apply(_ update: SessionUpdate) {
    switch update {
    case .restored(let snapshot):
      lab = snapshot.lab
      title = snapshot.title
      history = []
      for item in snapshot.history { upsert(item) }
      revision = snapshot.revision
      recovery = snapshot.recovery
      teacherReady = snapshot.phase == .plan
      progress = ""
      progressMessage = nil
      writingQuestion = false
      initialized = false
    case .started(let id):
      isRunning = true
      turn = id
      recovery = .none
      initialized = true
      lifecycle += 1
    case .ended(let revision, let continuation, let recovery):
      isRunning = false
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
      writingQuestion = ["probe", "recall", "ask_user_question"].contains(name)
    case .saved(let revision, let item):
      guard revision >= self.revision else { return }
      self.revision = revision
      upsert(item)
      if item.id == progressMessage {
        progress = ""
        progressMessage = nil
      }
    case .question(let question):
      if !history.contains(where: { $0.id == question.id.value }) {
        upsert(.question(id: question.id, content: question, answer: nil, reveal: nil))
      }
      writingQuestion = false
    case .teacherReady(let marker, let assessment):
      teacherReady = true
      recovery = .none
      upsert(.handoff(id: marker, assessment: assessment))
    case .failed: break
    case .connectionInterrupted:
      initialized = false
    }
  }

  private mutating func upsert(_ item: ConversationItem) {
    if let index = history.firstIndex(where: { $0.id == item.id }) {
      history[index] = item
    } else {
      history.append(item)
    }
  }
}
