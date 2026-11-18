import Connection
import ShortcutKit
import SwiftUI

public struct LabEntryView: View {
  @Bindable private var model: LabEntryModel
  @State private var action: Task<Void, Never>?
  @State private var loadingShown = false
  private let shortcuts: ShortcutStore
  private let delayLoading: @MainActor (Duration) async throws -> Void

  public init(model: LabEntryModel, shortcuts: ShortcutStore = .shared) {
    self.init(model: model, shortcuts: shortcuts, delayLoading: { try await Task.sleep(for: $0) })
  }

  init(model: LabEntryModel, shortcuts: ShortcutStore = .shared,
       delayLoading: @escaping @MainActor (Duration) async throws -> Void) {
    self.model = model
    self.shortcuts = shortcuts
    self.delayLoading = delayLoading
  }

  public var body: some View {
    GeometryReader { geometry in
      ScrollView {
        VStack(alignment: .leading, spacing: 28) {
          if let notice = model.notice { Text(notice).foregroundStyle(.secondary) }
          if let error = model.error {
            Label(error, systemImage: "exclamationmark.triangle")
              .foregroundStyle(.red)
              .textSelection(.enabled)
            if !model.savedLearningLoadFailed { Button("Retry", action: reload) }
          }
          ForEach(Self.sections(for: model), id: \.self) { section in
            switch section {
            case .newGoal:
              LearningIntroductionView(model: model, send: start,
                                       minimumHeight: max(0, geometry.size.height * 0.88 - 64),
                                       shortcuts: shortcuts)
            case .reload:
              Button("Reload learning", action: reload)
            }
          }
        }
        .font(.system(size: 16))
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(minHeight: max(0, geometry.size.height * 0.88 - 64))
        .padding(.horizontal, 28)
        .padding(.top, 32)
        .padding(.bottom, 32 + geometry.size.height * 0.12)
        .frame(maxWidth: 720)
        .frame(maxWidth: .infinity)
        .disabled(model.busy)
      }
    }
    .overlay(alignment: .top) {
      if model.busy && loadingShown {
        ProgressView(model.loadingMessage)
          .controlSize(.small)
          .frame(maxWidth: 980, alignment: .leading)
          .padding(.horizontal, 28)
          .padding(.top, 8)
          .frame(maxWidth: .infinity)
          .allowsHitTesting(false)
      }
    }
    .task(id: model.busy) {
      loadingShown = false
      guard model.busy else { return }
      try? await delayLoading(.milliseconds(500))
      if !Task.isCancelled { loadingShown = true }
    }
    .onDisappear { action?.cancel() }
  }

  enum Section: Hashable { case newGoal, reload }

  /// Reload is recovery for a catalog failure, not an ordinary start-screen action.
  static func sections(for model: LabEntryModel) -> [Section] {
    var sections: [Section] = model.catalog == nil ? [] : [.newGoal]
    if model.savedLearningLoadFailed { sections.append(.reload) }
    return sections
  }

  private func reload() { action = Task { await model.load() } }
  private func start() { action = Task { await model.start() } }
}
