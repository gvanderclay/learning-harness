import AppKit
import Connection
import SwiftUI
import Testing
@testable import Session

@Suite(.serialized)
@MainActor
struct ModelsSettingsViewTests {
  private func state(thinking: String = "medium") -> ModelsSettings {
    .init(
      choices: .init(tutor: .init(provider: "openai", id: "luna", thinking: thinking)),
      providers: [
        .init(id: "openai", name: "ChatGPT", available: true, billing: .plan),
        .init(id: "mistral", name: "Mistral", available: false, billing: .perUse)
      ],
      models: [
        .init(provider: "openai", id: "luna", name: "GPT-6 Luna", image: true,
              thinking: ["off", "medium"], defaultThinking: "medium", recommended: true),
        .init(provider: "mistral", id: "medium", name: "Mistral Medium (latest)", image: true,
              thinking: ["off", "high"], defaultThinking: "high", recommended: true,
              price: .init(input: 1.5, output: 7.5))
      ]
    )
  }

  @Test(.timeLimit(.minutes(1)), arguments: [420.0, 520.0], [false, true])
  func nativeTaskControlsAndProvidersFitBothWidthsAndAppearances(
    width: Double,
    dark: Bool
  ) async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    fixture.window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    fixture.window.setContentSize(.init(width: width, height: 1000))
    let initial = state()
    let model = ModelsSettingsModel(transport: .init(
      load: { initial }, save: { _ in initial }, saveKey: { _ in initial }, removeKey: { initial }
    ))
    let suite = "models-view-\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    fixture.host
      .rootView = AnyView(ModelsSettingsView(model: model).defaultAppStorage(defaults)
        .frame(width: width))
    try await fixture.wait("Models Settings loaded with native controls") {
      model.settings != nil && (try? fixture.accessibilityElement("Tutor model")) != nil
        && (try? fixture.accessibilityElement("Get a Mistral API key")) != nil
    }
    #expect(fixture.host.frame.width <= width + 1)
    for task in ModelsSettingsModel.TaskKind.allCases {
      let picker = try fixture.accessibilityElement("\(task.title) model")
      #expect(picker.value(forKey: "accessibilityEnabled") as? Bool == true)
      let thinking = try fixture.accessibilityElement("\(task.title) thinking")
      #expect(thinking.value(forKey: "accessibilityEnabled") as? Bool == (task == .tutor))
    }
    let save = try fixture.accessibilityElement("Save")
    #expect(save.value(forKey: "accessibilityEnabled") as? Bool == false)
    let showAll = try fixture.accessibilityElement("Show all models")
    #expect(showAll.value(forKey: "accessibilityEnabled") as? Bool == true)
    let contentFrame = fixture.window.convertToScreen(fixture.host.frame)
    for label in ["Tutor model", "Show all models", "Save", "Get a Mistral API key"] {
      let control = try fixture.accessibilityElement(label)
      let frame = try #require(control.value(forKey: "accessibilityFrame") as? NSRect)
      #expect(
        frame.minX >= contentFrame.minX - 1 && frame.maxX <= contentFrame.maxX + 1,
        "\(label) fits at \(width)"
      )
      #expect(
        frame.minY >= contentFrame.minY - 1 && frame.maxY <= contentFrame.maxY + 1,
        "\(label) is not clipped"
      )
    }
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
