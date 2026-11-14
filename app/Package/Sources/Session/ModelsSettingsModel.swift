import Connection
import Foundation
import Observation

@MainActor @Observable
public final class ModelsSettingsModel {
  public private(set) var settings: ModelsSettings?
  public private(set) var busy = false
  public private(set) var error: String?
  private let transport: ModelsSettingsTransport

  public init(connection: BackendConnection) {
    transport = ModelsSettingsTransport(connection: connection)
  }
  init(transport: ModelsSettingsTransport) { self.transport = transport }

  public enum TaskKind: String, CaseIterable, Identifiable {
    case tutor, checker, reading
    public var id: String { rawValue }
    public var title: String {
      switch self {
      case .tutor: "Tutor"
      case .checker: "Question checker"
      case .reading: "Reading and figures"
      }
    }
    public var detail: String {
      switch self {
      case .tutor: "Leads learning and practice, and summarizes long conversations. More thinking can improve answers but takes longer."
      case .checker: "Checks every assessment question before you see it. Faster models shorten the wait; weaker ones can miss flawed questions."
      case .reading: "Reads PDFs and makes checked figures. An image-capable model can inspect pages and drawings."
      }
    }
  }

  public func selection(_ task: TaskKind) -> ModelsSettings.Selection? {
    guard let choices = settings?.choices else { return nil }
    switch task {
    case .tutor: return choices.tutor
    case .checker: return choices.checker
    case .reading: return choices.reading
    }
  }
  public func effective(_ task: TaskKind) -> ModelsSettings.Selection? {
    selection(task) ?? settings?.choices.tutor
  }
  public func load() async { _ = await run { try await self.transport.load() } }

  public func choose(_ key: String, for task: TaskKind) async {
    guard let settings else { return }
    if key.isEmpty && task != .tutor {
      await save(nil, for: task)
      return
    }
    guard let model = settings.models.first(where: { $0.key == key }),
          settings.providers.first(where: { $0.id == model.provider })?.available == true,
          task != .reading || model.image else { return }
    let thinking = ["medium", "low", "high", "minimal", "xhigh", "max", "off"]
      .first(where: { model.thinking.contains($0) }) ?? model.thinking.first ?? "off"
    await save(.init(provider: model.provider, id: model.id, thinking: thinking), for: task)
  }
  public func think(_ level: String, for task: TaskKind) async {
    guard var selected = selection(task),
          settings?.models.first(where: { $0.key == selected.key })?.thinking
            .contains(level) == true else { return }
    selected.thinking = level
    await save(selected, for: task)
  }
  private func save(_ selection: ModelsSettings.Selection?, for task: TaskKind) async {
    guard var choices = settings?.choices else { return }
    switch task {
    case .tutor:
      guard let selection else { return }
      choices.tutor = selection
    case .checker: choices.checker = selection
    case .reading: choices.reading = selection
    }
    let saved = choices
    _ = await run { try await self.transport.save(saved) }
  }
  /// Returns success so the view clears the secret field only after persistence.
  public func saveKey(_ key: String) async -> Bool {
    await run { try await self.transport.saveKey(key) }
  }
  public func removeKey() async { _ = await run { try await self.transport.removeKey() } }
  public func repair() async {
    guard let choices = settings?.choices else { return }
    _ = await run { try await self.transport.save(choices) }
  }

  private func run(_ operation: @Sendable () async throws -> ModelsSettings) async -> Bool {
    guard !busy else { return false }
    busy = true
    error = nil
    defer { busy = false }
    do {
      settings = try await operation()
      return true
    }
    catch {
      switch error as? ConnectionFailure {
      case .invalid(let message), .conflict(let message),
           .unavailable(let message): self.error = message
      case .unauthorized: self.error = "The app is not authorized with the backend. Relaunch it."
      default: self.error = "Models could not be loaded or saved. Try again."
      }
      return false
    }
  }
}
