import Connection
import Foundation
import Observation

@MainActor @Observable
public final class ModelsSettingsModel {
  public private(set) var settings: ModelsSettings?
  public private(set) var loading = false
  public private(set) var loadError: String?
  private(set) var refreshing = false
  private(set) var refreshStatus: ModelsSettingsCopy.RefreshStatus?
  public private(set) var saving: Set<TaskKind> = []
  public private(set) var errors: [TaskKind: String] = [:]
  public private(set) var keyBusy = false
  public private(set) var keyError: String?
  public private(set) var resetting = false
  public private(set) var resetError: String?
  public var busy: Bool { loading || !saving.isEmpty || keyBusy || resetting }
  public var error: String? { loadError ?? resetError ?? keyError ?? errors.values.first }
  private let transport: ModelsSettingsTransport
  // PUT replaces all choices. Serialize mutations and construct each body from the latest
  // confirmed state so two independently enabled sections cannot overwrite each other.
  private var operationActive = false
  private var waiting: [CheckedContinuation<Void, Never>] = []

  public init(connection: BackendConnection) {
    transport = ModelsSettingsTransport(connection: connection)
  }
  init(transport: ModelsSettingsTransport) { self.transport = transport }

  public enum TaskKind: String, CaseIterable, Identifiable, Sendable {
    case tutor, checker, reading
    public var id: String { rawValue }
    public var title: String { ModelsSettingsCopy.title(self) }
    public var detail: String { ModelsSettingsCopy.detail(self) }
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

  public func load() async {
    guard !loading else { return }
    loading = true
    loadError = nil
    defer { loading = false }
    await acquire()
    defer { release() }
    do {
      try Task.checkCancellation()
      let loaded = try await transport.load()
      try Task.checkCancellation()
      settings = loaded
    } catch {
      if !Task.isCancelled { loadError = Self.message(error) }
    }
  }

  func open() async {
    await load()
    guard settings != nil, loadError == nil, !Task.isCancelled else { return }
    await refreshCatalog(force: false)
  }

  func refreshCatalog(force: Bool) async {
    guard settings != nil, !refreshing, !Task.isCancelled else { return }
    refreshing = true
    refreshStatus = nil
    defer { refreshing = false }
    do {
      // Leave pickers and key mutations usable while the backend checks public metadata.
      let result = try await transport.refresh(force)
      try Task.checkCancellation()
      if result.providers.contains(where: { $0.status != .fresh }) {
        // Re-read confirmed state in the same lane as saves. A refresh response must
        // never write earlier choices or key state over an in-flight settings change.
        await acquire()
        defer { release() }
        try Task.checkCancellation()
        let confirmed = try await transport.load()
        try Task.checkCancellation()
        settings = confirmed
      }
      if let status = ModelsSettingsCopy.catalogStatus(result) { refreshStatus = status }
    } catch {
      if !Task.isCancelled {
        refreshStatus = .init(message: ModelsSettingsCopy.refreshFailure, warning: true)
      }
    }
  }

  public func choose(_ key: String, for task: TaskKind) async {
    guard let settings else { return }
    if key.isEmpty && task != .tutor {
      await save(nil, for: task)
      return
    }
    guard let model = settings.models.first(where: { $0.key == key }),
          settings.providers.first(where: { $0.id == model.provider })?.available == true,
          task != .reading || model.image else { return }
    let current = effective(task)?.thinking
    let thinking = current.flatMap { model.thinking.contains($0) ? $0 : nil } ?? model
      .defaultThinking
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
    guard settings != nil, !saving.contains(task), !resetting else { return }
    saving.insert(task)
    errors[task] = nil
    defer { saving.remove(task) }
    await acquire()
    defer { release() }
    guard var choices = settings?.choices else { return }
    switch task {
    case .tutor:
      guard let selection else { return }
      choices.tutor = selection
    case .checker: choices.checker = selection
    case .reading: choices.reading = selection
    }
    do { settings = try await transport.save(choices) }
    catch { errors[task] = Self.message(error) }
  }

  /// Success belongs to this operation, never to a different in-flight request.
  public func saveKey(_ key: String) async -> Bool {
    guard !keyBusy, !loading,
          !key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
    keyBusy = true
    keyError = nil
    defer { keyBusy = false }
    await acquire()
    defer { release() }
    do {
      settings = try await transport.saveKey(key)
      return true
    } catch {
      keyError = Self.message(error)
      return false
    }
  }

  public func removeKey() async {
    guard !keyBusy else { return }
    keyBusy = true
    keyError = nil
    defer { keyBusy = false }
    await acquire()
    defer { release() }
    do { settings = try await transport.removeKey() }
    catch { keyError = Self.message(error) }
  }

  public func resetToDefaults() async {
    guard !resetting, let defaults = settings?.defaults else { return }
    resetting = true
    resetError = nil
    defer { resetting = false }
    await acquire()
    defer { release() }
    do {
      settings = try await transport.save(defaults)
      errors = [:]
    } catch { resetError = Self.message(error) }
  }

  private func acquire() async {
    if !operationActive { operationActive = true; return }
    await withCheckedContinuation { waiting.append($0) }
  }
  private func release() {
    if waiting.isEmpty { operationActive = false }
    else { waiting.removeFirst().resume() }
  }

  private static func message(_ error: any Error) -> String {
    switch error as? ConnectionFailure {
    case .invalid(let message), .conflict(let message), .unavailable(let message): message
    case .unauthorized: ModelsSettingsCopy.authorizationFailure
    default: ModelsSettingsCopy.unknownFailure
    }
  }
}
