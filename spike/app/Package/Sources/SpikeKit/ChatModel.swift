import Foundation
import Observation
import OpenAPIRuntime
import SpikeAPI

/// One session's chat: sends messages, shows the streamed reply and quiz cards, sends answers.
@MainActor
@Observable
public final class ChatModel {
  public struct Entry: Identifiable, Sendable {
    public enum Role: Sendable { case learner, agent, quiz }
    public let id: Int
    public let role: Role
    public var text: String
    public var quiz: QuizCard?
  }

  public private(set) var entries: [Entry] = []
  public private(set) var status = "Not connected"
  public private(set) var isStreaming = false
  public private(set) var deltaCount = 0
  public var draft = ""
  /// Sent once the stream is connected; for scripted smoke runs.
  public var autosend: String?
  /// Called with every decoded event; the app logs them in smoke runs.
  public var onEvent: (@MainActor (Components.Schemas.StreamEvent) -> Void)?
  /// Called when a new quiz card appears; smoke runs answer it.
  public var onQuestion: (@MainActor (QuizCard) -> Void)?
  /// True when the latest turn ended on a question, until the next turn streams text.
  public private(set) var lastTurnAskedQuestion = false
  /// An unanswered card blocks new messages; the backend refuses them too.
  public var hasOpenQuiz: Bool {
    entries.contains { $0.quiz.map { !$0.isAnswered } ?? false }
  }

  private let client: any APIProtocol
  private var nextId = 0
  /// Deltas after a message_end start a new agent entry.
  private var agentMessageEnded = true

  public let sessionId: String

  public init(client: any APIProtocol, sessionId: String = "spike") {
    self.client = client
    self.sessionId = sessionId
  }

  /// Opens the session's event stream and applies events until it ends.
  public func listen() async {
    do {
      let response = try await client.streamEvents(path: .init(sessionId: sessionId))
      let body = try response.ok.body.text_event_hyphen_stream
      status = "Connected"
      if let autosend {
        self.autosend = nil
        draft = autosend
        Task { await send() }
      }
      let events = body.asDecodedServerSentEventsWithJSONData(
        of: Components.Schemas.StreamEvent.self
      )
      for try await event in events {
        if let data = event.data {
          apply(data)
        }
      }
      status = "Stream closed"
    } catch {
      status = "Stream failed: \(error)"
    }
  }

  /// Sends the draft as a learner message.
  public func send() async {
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty else { return }
    guard !hasOpenQuiz else {
      status = "Answer the open question first"
      return
    }
    draft = ""
    append(.learner, text)
    do {
      let response = try await client.sendMessage(
        path: .init(sessionId: sessionId),
        body: .json(.init(text: text))
      )
      // Turn state is owned by the stream (agent_start / agent_end), not by this response,
      // which can arrive after the turn has already ended.
      switch response {
      case .accepted:
        break
      case .conflict:
        status = "A turn is already running"
      case .unauthorized:
        status = "Unauthorized"
      case .undocumented(let code, _):
        status = "Unexpected status \(code)"
      }
    } catch {
      status = "Send failed: \(error)"
    }
  }

  /// Sends the card's answer. The backend saves it, then the next turn streams in.
  public func submit(_ card: QuizCard) async {
    guard card.canSubmit else { return }
    card.isSubmitting = true
    card.error = nil
    defer { card.isSubmitting = false }
    do {
      let response = try await client.answerQuestion(
        path: .init(sessionId: sessionId, toolCallId: card.id),
        body: .json(card.request)
      )
      switch response {
      case .ok(let ok):
        card.result = try ok.body.json
      case .badRequest(let bad):
        card.error = (try? bad.body.json.error) ?? "Bad request"
      case .conflict(let conflict):
        card.error = (try? conflict.body.json.error) ?? "Conflict"
      case .notFound:
        card.error = "The backend has no such question"
      case .unauthorized:
        card.error = "Unauthorized"
      case .undocumented(let code, _):
        card.error = "Unexpected status \(code)"
      }
    } catch {
      card.error = "Answer failed: \(error)"
    }
  }

  /// Applies one decoded stream event.
  public func apply(_ event: Components.Schemas.StreamEvent) {
    onEvent?(event)
    switch event {
    case .text_delta(let delta):
      deltaCount += 1
      lastTurnAskedQuestion = false
      if let last = entries.indices.last, entries[last].role == .agent, !agentMessageEnded {
        entries[last].text += delta.delta
      } else {
        agentMessageEnded = false
        append(.agent, delta.delta)
      }
    case .agent_start:
      isStreaming = true
      agentMessageEnded = true
      lastTurnAskedQuestion = false
    case .message_end:
      agentMessageEnded = true
    case .agent_end:
      isStreaming = false
    case .error(let error):
      status = "Agent error: \(error.message)"
    case .question(let question):
      lastTurnAskedQuestion = true
      // A reconnect re-sends an open question; show each card once.
      guard !entries.contains(where: { $0.quiz?.id == question.toolCallId }) else { return }
      let card = QuizCard(question: question)
      entries.append(Entry(id: nextId, role: .quiz, text: question.question, quiz: card))
      nextId += 1
      onQuestion?(card)
    }
  }

  private func append(_ role: Entry.Role, _ text: String) {
    entries.append(Entry(id: nextId, role: role, text: text))
    nextId += 1
  }
}
