import AppKit
import Connection
import SwiftUI
import Testing
@testable import Session

private actor CatalogViewState {
  private(set) var value: ModelsSettings

  init(_ value: ModelsSettings) { self.value = value }
  func update(_ value: ModelsSettings) { self.value = value }
}

@Suite(.serialized)
@MainActor
struct ModelsSettingsViewTests {
  private func state(
    thinking: String = "medium",
    claudeStatus: String? = "Not found."
  ) -> ModelsSettings {
    .init(
      choices: .init(tutor: .init(provider: "openai", id: "luna", thinking: thinking)),
      providers: [
        .init(id: "openai", name: "ChatGPT", available: true, billing: .plan),
        .init(id: "mistral", name: "Mistral", available: false, billing: .perUse)
      ] + (claudeStatus.map {
        [.init(id: "claude-code", name: "Claude Code", available: false, reason: $0, billing: .cli)]
      } ?? []),
      models: [
        .init(provider: "openai", id: "luna", name: "GPT-6 Luna", image: true,
              thinking: ["off", "medium"], defaultThinking: "medium", recommended: true),
        .init(provider: "mistral", id: "medium", name: "Mistral Medium (latest)", image: true,
              thinking: ["off", "high"], defaultThinking: "high", recommended: true,
              price: .init(input: 1.5, output: 7.5))
      ]
    )
  }

  @Test(.timeLimit(.minutes(1)))
  func nativeControlsHaveTaskLabelsAndHonestInheritedAndKeyStates() async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let initial = state()
    let model = ModelsSettingsModel(transport: .init(
      load: { initial }, save: { _ in initial }, saveKey: { _ in initial }, removeKey: { initial }
    ))
    let suite = "models-view-\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    fixture.host.rootView = AnyView(ModelsSettingsView(model: model).defaultAppStorage(defaults))
    try await fixture.wait("Models Settings exposes native task and provider labels") {
      model.settings != nil && (try? fixture.accessibilityElement("Tutor model")) != nil
        && (try? fixture.accessibilityElement("Mistral API key")) != nil
    }
    for task in ModelsSettingsModel.TaskKind.allCases {
      let picker = try fixture.accessibilityElement("\(task.title) model")
      #expect(picker.value(forKey: "accessibilityEnabled") as? Bool == true)
      let thinking = try fixture.accessibilityElement("\(task.title) thinking")
      #expect(thinking.value(forKey: "accessibilityEnabled") as? Bool == (task == .tutor))
    }
    #expect((try fixture.accessibilityElement("Save"))
      .value(forKey: "accessibilityEnabled") as? Bool == false)
    #expect((try fixture.accessibilityElement("Show all models"))
      .value(forKey: "accessibilityEnabled") as? Bool == true)
  }

  // Static SwiftUI Text exposes AXValue. The shared control helper searches AXLabel
  // and requires a press action, which is not the static-status text contract.
  private func containsStaticText(_ text: String, in element: NSObject, depth: Int = 0) -> Bool {
    func value(_ accessor: String) -> Any? {
      let selector = NSSelectorFromString(accessor)
      guard element.responds(to: selector) else { return nil }
      return element.perform(selector)?.takeUnretainedValue()
    }
    if ["accessibilityValue", "accessibilityLabel"]
      .contains(where: { (value($0) as? String)?.contains(text) == true }) { return true }
    guard depth < 12 else { return false }
    return ["accessibilityChildrenInNavigationOrder", "accessibilityChildren"]
      .flatMap { value($0) as? [Any] ?? [] }.compactMap { $0 as? NSObject }
      .contains { containsStaticText(text, in: $0, depth: depth + 1) }
  }

  @Test(
    .timeLimit(.minutes(1)),
    arguments: [
      "Version 2.1.322. Sign-in is not checked.",
      "Version 2.1.258 is too old; needs 2.1.259 or later.",
      "Not found.",
      "Version could not be checked."
    ]
  )
  func claudeStatusIsVisibleWithoutAnAppSignInFlow(status: String) async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let initial = state(claudeStatus: status)
    let model = ModelsSettingsModel(transport: .init(
      load: { initial },
      save: { _ in initial },
      saveKey: { _ in initial },
      removeKey: { initial }
    ))
    fixture.host.rootView = AnyView(ModelsSettingsView(model: model))
    try await fixture.wait("Claude Code installation text appears") {
      containsStaticText(status, in: fixture.host)
    }
    #expect(containsStaticText(ModelsSettingsCopy.claudeCodeHelp, in: fixture.host))
  }

  @Test(.timeLimit(.minutes(1)))
  func absentClaudeProviderHidesItsRowAndCaption() async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let initial = state(claudeStatus: nil)
    let model = ModelsSettingsModel(transport: .init(
      load: { initial }, save: { _ in initial }, saveKey: { _ in initial }, removeKey: { initial }
    ))
    fixture.host.rootView = AnyView(ModelsSettingsView(model: model))
    try await fixture.wait("Settings without Claude Code loaded") {
      model.settings != nil && containsStaticText(ModelsSettingsCopy.mistral, in: fixture.host)
    }
    #expect(model.claudeCodeStatus == nil)
    #expect(containsStaticText(ModelsSettingsCopy.claudeCode, in: fixture.host) == false)
    #expect(containsStaticText(ModelsSettingsCopy.claudeCodeHelp, in: fixture.host) == false)
    #expect(containsStaticText(ModelsSettingsCopy.claudeCodeUnchecked, in: fixture.host) == false)
  }

  @Test(.timeLimit(.minutes(1)))
  func modelRefreshLoadsLocalChoicesFirstAndTheNativeButtonForcesARecheck() async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let initial = state()
    let backend = CatalogViewState(initial)
    let (requests, requestSink) = AsyncStream<Bool>.makeStream()
    let (replies, replySink) = AsyncStream<ModelCatalogRefresh>.makeStream()
    defer {
      requestSink.finish()
      replySink.finish()
    }
    let model = ModelsSettingsModel(transport: .init(
      load: { await backend.value }, save: { _ in initial },
      saveKey: { _ in initial }, removeKey: { initial },
      refresh: { force in
        requestSink.yield(force)
        for await reply in replies { return reply }
        throw CancellationError()
      }
    ))
    fixture.host.rootView = AnyView(ModelsSettingsView(model: model))
    try await fixture.wait("Local choices and refresh progress are both visible") {
      model.refreshing && (try? fixture.accessibilityElement("Tutor model")) != nil
        && containsStaticText("Checking for models…", in: fixture.host)
    }
    #expect(model.settings == initial)
    #expect((try fixture.accessibilityElement("Tutor model"))
      .value(forKey: "accessibilityEnabled") as? Bool == true)
    #expect((try fixture.accessibilityElement("Refresh models"))
      .value(forKey: "accessibilityEnabled") as? Bool == false)
    var iterator = requests.makeAsyncIterator()
    #expect(await iterator.next() == false)
    replySink.yield(.init(providers: [
      .init(id: "openai", status: .fresh, added: 0),
      .init(id: "mistral", status: .fresh, added: 0)
    ]))
    try await fixture.wait("Fresh cached models need no status or disabled button") {
      (try? fixture.accessibilityElement("Refresh models")
        .value(forKey: "accessibilityEnabled") as? Bool) == true
    }
    #expect(model.refreshStatus == nil)
    _ = try fixture.accessibilityElement("Refresh models")
      .perform(NSSelectorFromString("accessibilityPerformPress"))
    try await fixture.wait("Refresh button started a new check") { model.refreshing }
    #expect(await iterator.next() == true)
    let addition = ModelsSettings.CatalogModel(
      provider: "openai", id: "new", name: "New model", image: false, thinking: ["off"]
    )
    await backend.update(.init(
      choices: initial.choices, providers: initial.providers, models: initial.models + [addition]
    ))
    replySink.yield(.init(providers: [
      .init(id: "openai", status: .updated, added: 1),
      .init(id: "mistral", status: .failed, added: 0)
    ]))
    try await fixture.wait("Partial catalog feedback is visible in the native form") {
      containsStaticText("1 new model. See Show all models.", in: fixture.host)
        && containsStaticText("Couldn’t refresh Mistral.", in: fixture.host)
    }
    #expect(model.settings?.choices == initial.choices)
    #expect(model.settings?.models.contains(addition) == true)
  }

  @Test(.timeLimit(.minutes(1)))
  func loadAndSectionSaveUseHalfSecondProgressWithoutDisablingSiblingControls() async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let (results, sink) = AsyncStream<ModelsSettings>.makeStream()
    defer { sink.finish() }
    let initial = state()
    let model = ModelsSettingsModel(transport: .init(
      load: {
        for await state in results { return state }
        throw CancellationError()
      }, save: { _ in
        for await state in results { return state }
        throw CancellationError()
      }, saveKey: { _ in initial }, removeKey: { initial }
    ))
    let delay = ControlledLoadingDelay()
    defer { delay.cancel() }
    fixture.host.rootView = AnyView(ModelsSettingsView(model: model, delayLoading: delay.sleep))
    try await fixture
      .wait("Initial models load waiting before progress") {
        model.loading && delay.pendingCount == 1 }
    #expect(fixture.descendants(of: NSProgressIndicator.self).isEmpty)
    #expect(delay.durations == [.milliseconds(500)])
    delay.advance()
    try await fixture
      .wait("Delayed models load progress") {
        fixture.descendants(of: NSProgressIndicator.self).isEmpty == false }
    sink.yield(initial)
    try await fixture
      .wait("Initial models load finished") {
        model.settings != nil && fixture.descendants(of: NSProgressIndicator.self).isEmpty }
    let save = Task { await model.think("off", for: .tutor) }
    try await fixture
      .wait("Only Tutor waiting to save") { model.saving == [.tutor] && delay.pendingCount == 1 }
    #expect((try fixture.accessibilityElement("Tutor model"))
      .value(forKey: "accessibilityEnabled") as? Bool == false)
    #expect((try fixture.accessibilityElement("Question checker model"))
      .value(forKey: "accessibilityEnabled") as? Bool == true)
    #expect((try fixture.accessibilityElement("Show all models"))
      .value(forKey: "accessibilityEnabled") as? Bool == true)
    #expect(fixture.descendants(of: NSProgressIndicator.self).isEmpty)
    delay.advance()
    try await fixture
      .wait("Delayed Tutor save progress") {
        fixture.descendants(of: NSProgressIndicator.self).isEmpty == false }
    sink.yield(state(thinking: "off"))
    await save.value
    try await fixture
      .wait("Saved value and progress settled") {
        model.selection(.tutor)?.thinking == "off" && fixture
          .descendants(of: NSProgressIndicator.self).isEmpty }
    #expect(delay.durations.allSatisfy { $0 == .milliseconds(500) })
  }
}
