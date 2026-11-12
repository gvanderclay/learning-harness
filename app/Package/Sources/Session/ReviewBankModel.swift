import Connection
import Foundation
import Observation
import Questions

@MainActor @Observable
public final class ReviewBankModel {
  public private(set) var inbox = ReviewBank.Inbox()
  public private(set) var busy = false
  public private(set) var error: String?
  public private(set) var notice: String?
  public private(set) var card: QuestionCard?
  public private(set) var active: ReviewBank.Pending?
  public private(set) var nextDue: Date?
  public private(set) var pendingCommand: ReviewBank.Command?
  private let transport: ReviewBankTransport

  public init(connection: BackendConnection) { transport = .init(connection: connection) }
  init(transport: ReviewBankTransport) { self.transport = transport }

  public func load() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let saved = try await transport.load()
      try Task.checkCancellation()
      inbox = saved
      error = nil
      if let active, card?.result == nil, pendingCommand == nil,
         !saved.pending.contains(where: { $0.id == active.id }) {
        self.active = nil
        card = nil
      }
    } catch { self.error = Self.message(error) }
  }

  public func enroll(session: SessionID, question: String) async {
    await execute(.enroll(id: UUID().uuidString, session: session, question: question))
  }

  public func start(_ item: ReviewBank.Item) async {
    guard !busy, pendingCommand == nil else { return }
    if let pending = inbox.pending.first(where: { $0.itemID == item.id }) {
      show(pending)
    } else {
      await execute(.start(id: UUID().uuidString, item: item.id, version: item.version))
    }
  }

  public func submit(_ submission: CardSubmission) async {
    guard let active, card?.result == nil else { return }
    await execute(.answer(id: UUID().uuidString, attempt: active.id, version: active.version,
                          input: CardMapping.input(submission)))
  }

  public func suspend(_ item: ReviewBank.Item, reason: String) async {
    await execute(.suspend(id: UUID().uuidString, item: item.id, version: item.version,
                           reason: reason))
  }

  /// Reopen disk state, then replay the unchanged command receipt. No new attempt or answer ID.
  public func retry() async {
    guard !busy, let pendingCommand else { return }
    await load()
    guard error == nil else { return }
    await execute(pendingCommand, retry: true)
  }

  private func show(_ pending: ReviewBank.Pending) {
    if active?.id != pending.id || card == nil {
      active = pending
      card = .init(id: CardID(pending.id), content: CardMapping.content(pending.question),
                   restored: nil)
      nextDue = nil
    }
  }

  private func execute(_ command: ReviewBank.Command, retry: Bool = false) async {
    guard !busy, retry || pendingCommand == nil else { return }
    busy = true
    error = nil
    notice = nil
    pendingCommand = command
    defer { busy = false }
    do {
      let outcome = try await transport.command(command)
      // A returned result is durable even if the view's task was cancelled.
      switch outcome {
      case .item(let item):
        update(item)
        notice = item.suspensionReason == nil ? "Saved in Review." : "Suspended from future review."
        if item.suspensionReason != nil, active?.itemID == item.id {
          active = nil
          card = nil
        }
      case .pending(let pending):
        show(pending)
      case .result(let attempt, let item, let answer, let reveal):
        guard active?.id == attempt, let result = CardMapping.result(answer, reveal: reveal) else {
          throw ConnectionFailure.invalidResponse
        }
        card?.restore(result)
        nextDue = item.dueAt
        update(item)
        inbox = .init(items: inbox.items, pending: inbox.pending.filter { $0.id != attempt })
      }
      pendingCommand = nil
      // Refresh summaries (including the version increment on start), never old answers.
      do { inbox = try await transport.load() }
      catch { self.error = "The action was saved, but Review could not refresh. Reload Review." }
    } catch {
      self.error = Self.message(error)
      card?.submissionFailed(Self.message(error))
      switch error {
      case ConnectionFailure.invalid, ConnectionFailure.conflict, ConnectionFailure.missing,
           ConnectionFailure.unauthorized:
        pendingCommand = nil
      default: break
      }
    }
  }

  private func update(_ item: ReviewBank.Item) {
    inbox = .init(items: (inbox.items.filter { $0.id != item.id } + [item]).sorted {
      $0.dueAt == $1.dueAt ? $0.id < $1.id : $0.dueAt < $1.dueAt
    }, pending: inbox.pending)
  }

  private static func message(_ error: any Error) -> String {
    switch error {
    case ConnectionFailure.invalid(let text), ConnectionFailure.conflict(let text),
         ConnectionFailure.unavailable(let text): text
    case ConnectionFailure.unauthorized: "Review is not authorized. Relaunch the app."
    case ConnectionFailure.missing: "The source question or review attempt is unavailable."
    default: "Review could not confirm the action. Reload and retry the same action."
    }
  }
}
