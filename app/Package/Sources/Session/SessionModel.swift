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
      case handoff(Assessment)
      case interruptedTool(String)
    }
  }

  public private(set) var sessionID: SessionID?
  public private(set) var entries: [Entry] = []
  public var draft = ""
  public var error: String?
  private var state = SessionState()
  private var connected = false
  private var observation: Task<Void, Never>?
  private var opening: CheckedContinuation<Void, any Error>?
  private var generation = UUID()
  private let transport: SessionTransport
  private var cards: [SessionID: [CardID: QuestionCard]] = [:]
  private var drafts: [SessionID: String] = [:]
  private var pending: [SessionID: PendingCommand] = [:]
  private var sending: Set<SessionID> = []

  private struct PendingCommand {
    let id: CommandID
    let action: SessionAction
  }

  public var lab: String? { state.lab }
  public var isRunning: Bool { state.isRunning }
  public var continuation: TurnID? { state.continuation }
  public var teacherReady: Bool { state.teacherReady }
  public var progress: String { state.progress }
  public var writingQuestion: Bool { state.writingQuestion }
  public var isConnected: Bool { connected && state.initialized }
  public var hasPendingCommand: Bool { sessionID.map { pending[$0] != nil } ?? false }
  public var isSubmitting: Bool { sessionID.map { sending.contains($0) } ?? false }
  public var canSend: Bool {
    isConnected && !isRunning && !teacherReady && !hasPendingCommand && !isSubmitting
      && continuation == nil
      && !entries.contains {
        if case .question(let card) = $0.content { return card.result == nil }
        return false
      }
  }
  public var canContinue: Bool {
    isConnected && !isRunning && !teacherReady && continuation != nil && !hasPendingCommand
      && !isSubmitting
  }
  public var canAnswer: Bool {
    isConnected && !isRunning && !teacherReady && !hasPendingCommand && !isSubmitting
  }

  public init(connection: BackendConnection) {
    transport = SessionTransport(connection: connection)
  }
  init(transport: SessionTransport) { self.transport = transport }

  isolated deinit {
    observation?.cancel()
    opening?.resume(throwing: CancellationError())
  }

  public func open(_ session: SessionID) async throws {
    close()
    let changed = sessionID != session
    let request = generation
    sessionID = session
    connected = false
    if changed {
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
            self.opening?.resume(throwing: error)
            self.opening = nil
            if !Task.isCancelled { self.error = "Connection lost. Reconnect to restore history." }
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

  public func answer(_ question: CardID, draft: CardSubmission) async throws {
    guard canAnswer, let sessionID, let card = cards[sessionID]?[question], card.result == nil
    else {
      throw ConnectionFailure.conflict("This question is not ready for an answer.")
    }
    card.markSubmitting()
    try await begin(.answer(QuestionID(question.value), CardMapping.input(draft)))
  }

  public func continueInterrupted() async throws {
    guard canContinue else { throw ConnectionFailure.conflict("Continue is not available.") }
    try await begin(.continueInterrupted)
  }

  public func retryPending() async throws {
    guard let sessionID, let command = pending[sessionID], !sending.contains(sessionID) else {
      return
    }
    try await open(sessionID)
    guard self.sessionID == sessionID else { throw CancellationError() }
    try await perform(command, session: sessionID)
  }

  public func abort() async throws {
    guard let sessionID else { return }
    try await transport.abort(sessionID)
  }

  public func close() {
    if let sessionID { drafts[sessionID] = draft }
    generation = UUID()
    observation?.cancel()
    observation = nil
    opening?.resume(throwing: CancellationError())
    opening = nil
    connected = false
  }

  private func begin(_ action: SessionAction) async throws {
    guard let sessionID else { throw ConnectionFailure.missing }
    let command = PendingCommand(id: CommandID(UUID()), action: action)
    pending[sessionID] = command
    try await perform(command, session: sessionID)
  }

  private func perform(_ command: PendingCommand, session: SessionID) async throws {
    let request = generation
    sending.insert(session)
    defer { sending.remove(session) }
    do {
      _ = try await transport.submit(session, command.id, command.action)
      pending[session] = nil
      if case .message(let text) = command.action {
        if sessionID == session, draft == text { draft = "" }
        if drafts[session] == text { drafts[session] = "" }
      }
      guard sessionID == session, generation == request, !Task.isCancelled else { return }
      connected = false
      do {
        try await open(session)
        error = nil
      } catch {
        self.error = "Command accepted. Reconnect to restore its saved result."
      }
    } catch {
      let definite: Bool
      switch error {
      case ConnectionFailure.invalid, ConnectionFailure.conflict,
           ConnectionFailure.unauthorized, ConnectionFailure.missing:
        definite = true
      default: definite = false
      }
      if definite { pending[session] = nil }
      if case .answer(let id, _) = command.action {
        cards[session]?[CardID(id.value)]?.submissionFailed(
          definite
            ? "Answer was rejected. Your draft is kept."
            : "Response lost. Reconnect, then retry the same answer."
        )
      }
      guard sessionID == session, generation == request, !Task.isCancelled else { throw error }
      self.error =
        definite
          ? "Command rejected. Your input is kept."
          : "Response uncertain. Retry checks the saved command without sending it twice."
      try? await open(session)
      throw error
    }
  }

  func apply(_ update: SessionUpdate) {
    state.apply(update)
    if case .failed(let message) = update {
      error = message
      connected = false
    }
    if case .restored = update { connected = true }
    if case .started = update { connected = true }
    if case .ended = update { connected = true }
    guard let sessionID else { return }
    var existing = cards[sessionID] ?? [:]
    entries = state.history.map { item in
      let content: Entry.Content
      switch item {
      case .text(_, let author, let text, let failed):
        content = .text(author: author, markdown: text, failed: failed)
      case .question(let id, let presentation, let answer, let reveal):
        let cardID = CardID(id.value)
        let cardContent = CardMapping.content(presentation)
        let result = CardMapping.result(answer, reveal: reveal)
        let card: QuestionCard
        if let previous = existing[cardID], previous.content == cardContent {
          previous.restore(result)
          card = previous
        } else {
          card = QuestionCard(id: cardID, content: cardContent, restored: result)
          existing[cardID] = card
        }
        content = .question(card)
      case .handoff(_, let assessment): content = .handoff(assessment)
      case .interruptedTool(_, let name, let text): content = .interruptedTool("\(name): \(text)")
      }
      return Entry(id: item.id, content: content)
    }
    cards[sessionID] = existing
  }
}
