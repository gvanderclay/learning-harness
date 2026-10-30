import Foundation
import Observation
import OpenAPIRuntime
import SpikeAPI

/// One session's chat: sends messages and shows the streamed reply.
@MainActor
@Observable
public final class ChatModel {
  public struct Entry: Identifiable, Equatable, Sendable {
    public enum Role: Sendable { case learner, agent }
    public let id: Int
    public let role: Role
    public var text: String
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

  private let client: any APIProtocol
  private let sessionId: String
  private var nextId = 0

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
        of: Components.Schemas.StreamEvent.self)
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
    draft = ""
    append(.learner, text)
    do {
      let response = try await client.sendMessage(
        path: .init(sessionId: sessionId),
        body: .json(.init(text: text))
      )
      switch response {
      case .accepted:
        isStreaming = true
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

  /// Applies one decoded stream event.
  public func apply(_ event: Components.Schemas.StreamEvent) {
    onEvent?(event)
    switch event {
    case .text_delta(let delta):
      deltaCount += 1
      if let last = entries.indices.last, entries[last].role == .agent, isStreaming {
        entries[last].text += delta.delta
      } else {
        isStreaming = true
        append(.agent, delta.delta)
      }
    case .message_end:
      isStreaming = false
    case .agent_end:
      isStreaming = false
    case .error(let error):
      isStreaming = false
      status = "Agent error: \(error.message)"
    }
  }

  private func append(_ role: Entry.Role, _ text: String) {
    entries.append(Entry(id: nextId, role: role, text: text))
    nextId += 1
  }
}
