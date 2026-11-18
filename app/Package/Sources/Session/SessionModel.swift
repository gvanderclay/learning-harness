import Connection
import Foundation
import Observation
import Questions

@MainActor @Observable
public final class SessionModel {
  public struct Entry: Identifiable {
    public let id: String
    public let content: Content
    public enum Content {
      case text(author: ConversationItem.Author, markdown: String, failed: Bool)
      case question(QuestionCard)
      case practiceProblem(String)
      case practiceConclusion(PracticeConclusion)
      case handoff(Assessment)
      case plan(LearningMap)
      case labMaterial(LabMaterial)
      case sourceRead(SourceRead)
      case figure(svg: String, notes: String)
      case interruptedTool(String)
    }
  }

  public var onDeleted: (@MainActor (SessionID) -> Void)?
  public private(set) var deletedSessionID: SessionID?
  public private(set) var sessionID: SessionID?
  public private(set) var entries: [Entry] = []
  public var draft = ""
  public var error: String?
  /// Counts the moments the saved-learning list's status for this session may change: a turn
  /// ended or a new question appeared. Opening or reconnecting alone does not count.
  public private(set) var savedStatusChanges = 0
  private var state = SessionState()
  private var connected = false
  private var modelSettingsFailure: String?
  private var replyFailureMessage: String { modelSettingsFailure ?? ReplyFailureMessage.generic }
  private var observation: Task<Void, Never>?
  private var opening: CheckedContinuation<Void, any Error>?
  private var generation = UUID()
  private let transport: SessionTransport
  private var cards: [SessionID: [CardID: QuestionCard]] = [:]
  private var drafts: [SessionID: String] = [:]
  private var pending: [SessionID: PendingCommand] = [:]
  private var sending: Set<SessionID> = []
  /// Earlier maps, lab specs and learner-file reads the reader has opened. Window memory only, like drafts.
  private var openedDisclosures: [SessionID: Set<String>] = [:]

  private struct PendingCommand {
    let id: CommandID
    let action: SessionAction
    var confirmedMissing = false
  }

  public var lab: String? { state.lab }
  /// A learning session keeps its saved goal as title even after a lab is chosen.
  public var title: String { state.title ?? state.lab ?? "Learning" }
  /// The built-course lesson this conversation is an attempt at, when it is one.
  public var courseLesson: SessionLesson? { state.lesson }
  /// A bounded, single-line window label: the lesson's title while a course lesson is open,
  /// else the saved goal. The saved goal and conversation stay intact.
  public var windowTitle: String { WindowTitle.bounded(courseLesson?.title ?? title) }
  /// The lab explicitly chosen within a learning session.
  public var associatedLab: String? { state.lab }
  public var isRunning: Bool { state.isRunning }
  /// The saved attempt revision of the open session. Finish sends this exact revision so a
  /// changed attempt is refused instead of sealed on evidence the learner did not see.
  public var revision: Int { state.revision }
  public var continuation: TurnID? { state.continuation }
  public var phase: SessionSnapshot.Phase { state.phase }
  public var recovery: SessionRecovery { state.recovery }
  /// Title of the node the latest tagged question is about, on the latest map.
  public var positionTitle: String? {
    guard let map = state.currentMap, let id = state.position.current else { return nil }
    return map.nodes.first { $0.id == id }?.title
  }
  public var activePracticeProblem: String? {
    let concluded = Set(entries.compactMap { entry -> String? in
      if case .practiceConclusion(let conclusion) = entry.content { return conclusion.problemID }
      return nil
    })
    return entries.last { entry in
      if case .practiceProblem = entry.content { return !concluded.contains(entry.id) }
      return false
    }?.id
  }
  public var canStartPractice: Bool {
    // canSend stays true while running so messages can queue (decisions.md §35); starting
    // practice still needs a settled session.
    phase != .practice && hasMap && canSend && !isRunning && recovery == .none
  }
  public var hasMap: Bool { state.currentMap != nil }
  var learningPosition: LearningPosition { state.position }
  var expandedDisclosures: Set<String> { sessionID.flatMap { openedDisclosures[$0] } ?? [] }
  /// Ephemeral presentation assembled from the current session's complete reading state.
  var reading: SessionReadingContent {
    SessionReadingContent(
      entries: entries, progress: progress, progressMessage: progressMessage,
      position: learningPosition, expandedDisclosures: expandedDisclosures,
      outsideLessonMaterial: courseLesson != nil
    )
  }
  private var pendingQuestion: QuestionCard? { SessionReadingContent.firstPending(in: entries) }

  /// Why a lab cannot be chosen right now, or nil. Choosing sends one explicit command through
  /// the same acceptance lane as every other command, so every refusal here also blocks it.
  public var labChoiceBlock: String? {
    if phase == .practice { return "Practice keeps its source material fixed." }
    if associatedLab != nil { return "This session already uses a lab." }
    if !isConnected {
      return isConnecting ? "Wait for the session to connect." : "Reconnect to continue."
    }
    if hasPendingCommand || isSubmitting { return "Check your saved command first." }
    if isRunning { return "Wait for the tutor to finish." }
    if hasOpenQuestion { return "Answer or skip the open question first." }
    if state.recovery != .none { return "Continue or retry the interrupted reply first." }
    return nil
  }
  public var canUseLab: Bool { labChoiceBlock == nil }
  public var replyFailed: Bool { if case .failed = state.recovery { true } else { false } }
  public var replyAborted: Bool { if case .aborted = state.recovery { true } else { false } }
  public var replyMissing: Bool { if case .missing = state.recovery { true } else { false } }
  public var replyStalled: Bool { if case .stalled = state.recovery { true } else { false } }
  public var pendingConfirmedMissing: Bool {
    sessionID.flatMap { pending[$0]?.confirmedMissing } ?? false }
  /// Any unresolved question, including a collapsed check. While one is pending it is the
  /// session's only input, so the message field steps aside.
  var hasOpenQuestion: Bool { pendingQuestion != nil }
  public var progress: String { state.progress }
  var progressMessage: String? { state.progressMessage }
  public var writingQuestion: Bool { state.writingQuestion }
  var readingSources: Bool { state.readingSources }
  var sourceReadingStatus: String? { state.sourceReadingStatus }
  var streamingText: Bool { state.streamingText }
  public var isConnected: Bool { connected && state.initialized }
  /// An open (first, Reconnect, or the reopen after a command) is still in flight. Only a
  /// dropped connection or a failed open reads as disconnected. Gates still use `isConnected`.
  public var isConnecting: Bool { !isConnected && opening != nil }
  public var hasPendingCommand: Bool { sessionID.map { pending[$0] != nil } ?? false }
  public var isSubmitting: Bool { sessionID.map { sending.contains($0) } ?? false }
  /// Learning sessions keep the composer after the probe (planning and teaching).
  public var canSend: Bool {
    isConnected && !hasPendingCommand && !isSubmitting
      && !state.recovery.allowsContinue && !replyFailed && !hasOpenQuestion
  }
  public var queuedSteers: [QueuedSteer] { state.queuedSteers }
  public var canDismissSteer: Bool { isConnected && !hasPendingCommand && !isSubmitting }
  public var canContinue: Bool {
    isConnected && !isRunning && state.recovery.allowsContinue
      && !hasPendingCommand && !isSubmitting && !hasOpenQuestion
  }
  /// The menu's specific stopped-reply action shares all of the ordinary Continue gates.
  public var canContinueStoppedReply: Bool { replyAborted && canContinue }
  public var canRetryReply: Bool {
    isConnected && !isRunning && replyFailed && !hasOpenQuestion
      && !hasPendingCommand && !isSubmitting
  }
  public var canAnswer: Bool {
    isConnected && !isRunning && !hasPendingCommand && !isSubmitting
  }
  /// A saved conclusion whose teacher never started; only an explicit Continue starts it.
  public var teacherPending: Bool { state.recovery == .teacherPending }

  public init(connection: BackendConnection) {
    transport = SessionTransport(connection: connection)
  }
  init(transport: SessionTransport) { self.transport = transport }

  isolated deinit {
    observation?.cancel()
    opening?.resume(throwing: CancellationError())
  }

  public func open(_ session: SessionID) async throws {
    try await open(session, request: UUID())
  }

  private func open(_ session: SessionID, request: UUID) async throws {
    try Task.checkCancellation()
    close()
    generation = request
    let changed = sessionID != session
    sessionID = session
    deletedSessionID = nil
    connected = false
    if changed {
      modelSettingsFailure = nil
      state = SessionState()
      entries = []
      draft = drafts[session] ?? ""
    }
    let transport = transport
    try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { (ready: CheckedContinuation<Void, any Error>) in
        opening = ready
        observation = Task { [weak self] in
          do {
            let stream = try await transport.watch(session)
            var first = true
            for try await update in stream {
              try Task.checkCancellation()
              guard let self, self.generation == request else { return }
              if first {
                guard case .restored(let snapshot) = update, snapshot.id == session else {
                  throw ConnectionFailure.invalidResponse
                }
                first = false
              }
              self.apply(update)
              if case .deleted = update { return }
              if self.state.initialized {
                self.connected = true
                self.opening?.resume()
                self.opening = nil
              }
            }
            throw ConnectionFailure.unavailable("Connection closed. Reconnect to restore history.")
          } catch {
            guard let self, self.generation == request else { return }
            self.connected = false
            self.state.clearWorkingActivity()
            self.opening?.resume(throwing: error)
            self.opening = nil
            if error is ConnectionFailure, case ConnectionFailure.missing = error {
              self.forgetDeleted(session)
            }
            else if !Task
              .isCancelled { self.error = "Connection lost. Reconnect to restore history." }
          }
        }
      }
    } onCancel: {
      Task { @MainActor [weak self] in
        guard let self, self.generation == request else { return }
        self.close()
      }
    }
  }

  public func send(_ text: String) async throws {
    guard canSend, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      throw ConnectionFailure.invalid("Wait for the session to be ready before sending.")
    }
    try await begin(.message(text))
  }

  public func dismissSteer(_ id: String) async throws {
    guard canDismissSteer, queuedSteers.contains(where: { $0.id == id }) else {
      throw ConnectionFailure.conflict("This queued message is no longer waiting.")
    }
    try await begin(.dismissSteer(id))
  }

  public func answer(_ question: CardID, draft: CardSubmission) async throws {
    guard canAnswer, let sessionID, let card = cards[sessionID]?[question], card.result == nil,
          pendingQuestion === card
    else {
      throw ConnectionFailure.conflict("This question is not ready for an answer.")
    }
    try await begin(.answer(QuestionID(question.value), CardMapping.input(draft)))
  }

  public func answer(_ card: QuestionCard, draft: CardSubmission) async throws {
    guard let sessionID, cards[sessionID]?[card.id] === card else {
      throw ConnectionFailure.conflict("This question is no longer active.")
    }
    try await answer(card.id, draft: draft)
  }

  /// The learner's explicit choice. Never inferred from a recommendation, a read spec or prose.
  public func useLab(_ lab: String) async throws {
    guard canUseLab, LabCatalog.isStartableLabID(lab) else {
      throw ConnectionFailure.conflict("Choosing this lab is not available.")
    }
    try await begin(.useLab(lab))
  }

  public func continueInterrupted() async throws {
    guard canContinue else { throw ConnectionFailure.conflict("Continue is not available.") }
    try await begin(.continueInterrupted)
  }

  public func retryReply() async throws {
    guard canRetryReply else { throw ConnectionFailure.conflict("Retry reply is not available.") }
    try await begin(.continueInterrupted)
  }

  /// A missing receipt enables a separate, explicit retry. A check never posts the command.
  public func retryPending() async throws {
    guard let sessionID, let command = pending[sessionID], !sending.contains(sessionID) else {
      return
    }
    sending.insert(sessionID)
    pending[sessionID]?.confirmedMissing = false
    defer { sending.remove(sessionID) }
    try await open(sessionID)
    let request = generation
    guard self.sessionID == sessionID, !Task.isCancelled else { throw CancellationError() }
    do {
      let accepted = try await transport.commandAccepted(sessionID, command.id, command.action)
      guard self.sessionID == sessionID, generation == request, !Task.isCancelled,
            pending[sessionID]?.id == command.id else { throw CancellationError() }
      if accepted {
        acceptedCommand(command, session: sessionID)
        // Acceptance is final even if this replacement feed fails.
        await restoreAccepted(sessionID)
      } else if command.confirmedMissing {
        try await perform(command, session: sessionID, recovering: true)
      } else {
        pending[sessionID]?.confirmedMissing = true
        error = "The command was not accepted. Retry the same command to send your saved input."
      }
    } catch {
      guard self.sessionID == sessionID, generation == request,
            !Task.isCancelled else { throw error }
      // Errors, including an ID conflict, are not proof of non-acceptance.
      pending[sessionID]?.confirmedMissing = false
      self.error = "Acceptance could not be checked. Your input is kept; check again before retrying."
      throw error
    }
  }

  /// A disclosure toggled in the page: an answer reveal, tutor notes, an earlier map or a spec.
  func setDisclosure(_ id: String, expanded: Bool) {
    guard let sessionID,
          let target = SessionReadingContent.disclosureTarget(for: id, in: entries) else { return }
    switch target {
    case .sessionEntry(let entryID):
      if expanded { openedDisclosures[sessionID, default: []].insert(entryID) }
      else { openedDisclosures[sessionID]?.remove(entryID) }
    case .question(let card):
      card.explanationExpanded = expanded
    }
  }

  public func abort() async throws {
    guard let sessionID else { return }
    state.clearWorkingActivity()
    try await transport.abort(sessionID)
  }

  public func close() {
    state.clearWorkingActivity()
    if let sessionID { drafts[sessionID] = draft }
    generation = UUID()
    observation?.cancel()
    observation = nil
    opening?.resume(throwing: CancellationError())
    opening = nil
    connected = false
  }

  /// Remove ephemeral copies too; a later selection must never display a deleted conversation.
  public func forgetDeleted(_ id: SessionID) {
    cards[id] = nil
    drafts[id] = nil
    pending[id] = nil
    openedDisclosures[id] = nil
    guard sessionID == id else { return }
    close()
    drafts[id] = nil
    sessionID = nil
    state = SessionState()
    entries = []
    draft = ""
    error = nil
    deletedSessionID = id
    onDeleted?(id)
  }

  private func begin(_ action: SessionAction) async throws {
    try Task.checkCancellation()
    guard let sessionID else { throw ConnectionFailure.missing }
    let command = PendingCommand(id: CommandID(UUID()), action: action)
    pending[sessionID] = command
    if case .answer(let question, _) = action {
      cards[sessionID]?[CardID(question.value)]?.markSubmitting() }
    try await perform(command, session: sessionID)
  }

  private func perform(_ command: PendingCommand, session: SessionID,
                       recovering: Bool = false) async throws {
    let request = generation
    sending.insert(session)
    defer { sending.remove(session) }
    do {
      _ = try await transport.submit(session, command.id, command.action)
      acceptedCommand(command, session: session)
      guard sessionID == session, generation == request, !Task.isCancelled else { return }
      await restoreAccepted(session)
    } catch {
      let definite: Bool
      switch error {
      case ConnectionFailure.invalid, ConnectionFailure.conflict,
           ConnectionFailure.unauthorized, ConnectionFailure.missing:
        // A rejected resend says nothing about a delayed, previously uncertain attempt.
        definite = !recovering
      default: definite = false
      }
      if definite { pending[session] = nil } else { pending[session]?.confirmedMissing = false }
      if case .answer(let id, _) = command.action, let card = cards[session]?[CardID(id.value)],
         card.result == nil {
        card.submissionFailed(
          definite
            ? "Answer was rejected. Your draft is kept."
            : "Response uncertain. Check saved acceptance before retrying."
        )
      }
      guard sessionID == session, generation == request, !Task.isCancelled else { throw error }
      self.error =
        definite
          ? rejectionText(command.action)
          : "Response uncertain. Check whether your saved command was accepted."
      let reconnect = UUID()
      try? await open(session, request: reconnect)
      if definite, sessionID == session, generation == reconnect, !Task.isCancelled {
        self.error = rejectionText(command.action)
      }
      throw error
    }
  }

  /// A definite refusal leaves the saved conversation untouched, including any lab choice.
  private func rejectionText(_ action: SessionAction) -> String {
    if case .useLab = action { return "The lab was not chosen. Nothing was changed." }
    if case .dismissSteer = action {
      return "The message could not be dismissed. Reconnect to check saved state." }
    return "Command rejected. Your input is kept."
  }

  private func restoreAccepted(_ session: SessionID) async {
    connected = false
    let reconnect = UUID()
    do {
      try await open(session, request: reconnect)
      guard generation == reconnect, !Task.isCancelled else { return }
      error = replyFailed ? replyFailureMessage : nil
    } catch {
      guard generation == reconnect, !Task.isCancelled else { return }
      self.error = "Command accepted. Reconnect to restore its saved result."
    }
  }

  private func acceptedCommand(_ command: PendingCommand, session: SessionID) {
    guard pending[session]?.id == command.id else { return }
    pending[session] = nil
    if case .message(let text) = command.action {
      if sessionID == session, draft == text { draft = "" }
      if drafts[session] == text { drafts[session] = "" }
    }
  }

  func apply(_ update: SessionUpdate) {
    if case .deleted = update {
      if let sessionID { forgetDeleted(sessionID) }
      return
    }
    let wasRunning = state.isRunning
    let hadOpenQuestion = hasOpenQuestion
    defer {
      var restoring = false
      if case .restored = update { restoring = true }
      if !restoring,
         (wasRunning && !state.isRunning) || (!hadOpenQuestion && hasOpenQuestion) {
        savedStatusChanges += 1
      }
    }
    state.apply(update)
    if case .failed(let message) = update {
      modelSettingsFailure = ReplyFailureMessage.settings(message)
      error = replyFailureMessage
    }
    if case .connectionInterrupted(let message) = update {
      error = message
      connected = false
    }
    if case .restored = update { connected = true }
    if case .started = update {
      modelSettingsFailure = nil
      connected = true
    }
    if case .ended = update {
      connected = true
      if replyFailed {
        error = replyFailureMessage
      } else if !hasPendingCommand {
        error = nil
      }
    }
    // These updates change only transient presentation state, never saved history or card
    // roles/results. Avoid rebuilding every entry (and restoring every card) on each delta.
    switch update {
    case .progress, .writingQuestion, .toolEnded, .queuedSteers: return
    default: break
    }
    guard let sessionID else { return }
    var existing = cards[sessionID] ?? [:]
    var teachingSeen = false
    entries = state.history.map { item in
      let content: Entry.Content
      switch item {
      case .text(_, let author, let text, let failed):
        content = .text(author: author, markdown: text, failed: failed)
      case .question(let id, let presentation, let answer, let reveal, let tag):
        let cardID = CardID(id.value)
        let cardContent = CardMapping.content(presentation)
        let result = CardMapping.result(answer, reveal: reveal)
        if tag != nil { teachingSeen = true }
        var role = CardMapping.role(tag)
        // Teacher decisions follow the reading too. Keep plan confirmation open; after
        // teaching begins only predictions have an open arrival (copied teacher/20-teaching).
        if case .ask = presentation,
           teachingSeen || (state.phase == .teach && result == nil) {
          role = .check
        } else if tag == nil, let previous = existing[cardID], previous.role == .check {
          role = .check
        }
        let card: QuestionCard
        if let previous = existing[cardID], previous.content == cardContent,
           previous.role == role {
          previous.restore(result)
          card = previous
        } else {
          card = QuestionCard(id: cardID, content: cardContent, restored: result, role: role)
          existing[cardID] = card
        }
        content = .question(card)
      case .practiceProblem(_, let statement): content = .practiceProblem(statement)
      case .practiceConclusion(_, let conclusion): content = .practiceConclusion(conclusion)
      case .handoff(_, let assessment): content = .handoff(assessment)
      case .plan(_, let map): content = .plan(map)
      case .labMaterial(_, let material): content = .labMaterial(material)
      case .sourceRead(_, let source): content = .sourceRead(source)
      case .figure(_, let svg, let notes): content = .figure(svg: svg, notes: notes)
      case .interruptedTool(_, let name, let text): content = .interruptedTool("\(name): \(text)")
      }
      return Entry(id: item.id, content: content)
    }
    cards[sessionID] = existing
  }
}
