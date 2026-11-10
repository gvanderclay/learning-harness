import Connection
import SwiftUI

public struct LabEntryView: View {
  @Bindable private var model: LabEntryModel
  @State private var action: Task<Void, Never>?
  @State private var loadingShown = false
  private let delayLoading: @MainActor (Duration) async throws -> Void

  public init(model: LabEntryModel) {
    self.init(model: model, delayLoading: { try await Task.sleep(for: $0) })
  }

  init(model: LabEntryModel,
       delayLoading: @escaping @MainActor (Duration) async throws -> Void) {
    self.model = model
    self.delayLoading = delayLoading
  }

  public var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 28) {
        if let error = model.error {
          Label(error, systemImage: "exclamationmark.triangle")
            .foregroundStyle(.red)
            .textSelection(.enabled)
          Button("Retry", action: reload)
        }
        ForEach(Self.sections(for: model), id: \.self) { section in
          switch section {
          case .newGoal:
            LearningIntroductionView(model: model, send: start)
          case .reload:
            // With no labs, the removed legacy-probe list left an empty but still-spaced slot
            // above this button. Keep that measured 28 pt so a lab-free entry does not shift.
            Button("Reload learning", action: reload)
              .padding(.top, model.catalog?.labs.isEmpty == true ? 28 : 0)
          }
        }
      }
      .font(.system(size: 16))
      .frame(maxWidth: 980, alignment: .leading)
      .padding(.horizontal, 28)
      .padding(.vertical, 32)
      .frame(maxWidth: .infinity, alignment: .top)
      .disabled(model.busy)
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

  /// What the goal-first entry shows, top to bottom; a pending start shows only its recovery.
  /// Saved learning is resumed from the sidebar (owner, 2026-11-08, "B"; decisions §14).
  static func sections(for model: LabEntryModel) -> [Section] {
    guard model.catalog != nil else { return [] }
    return model.hasPendingStart ? [.newGoal] : [.newGoal, .reload]
  }

  private func reload() { action = Task { await model.load() } }
  private func start() { action = Task { await model.start() } }
}
