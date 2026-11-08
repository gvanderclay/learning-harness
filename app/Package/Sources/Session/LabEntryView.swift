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
        if let lab = model.selected {
          LabIntroductionView(model: model, lab: lab, start: start)
        } else if let catalog = model.catalog {
          ForEach(Self.sections(for: model), id: \.self) { section in
            switch section {
            case .resume:
              if let current = model.current { resumeSection(current) }
            case .newGoal:
              LearningIntroductionView(model: model, send: start)
            case .savedLearning:
              SavedLearningView(catalog: catalog, resume: resume, select: model.select)
              Button("Reload learning", action: reload)
            }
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

  enum Section: Hashable { case resume, newGoal, savedLearning }

  /// What the goal-first entry shows, top to bottom; a pending start shows only its recovery.
  /// Saved learning is resumed from the sidebar, so only a current legacy probe, which the
  /// sidebar does not list, gets a Resume card first (owner, 2026-11-08, "B"; decisions §14).
  static func sections(for model: LabEntryModel) -> [Section] {
    guard model.selected == nil, model.catalog != nil else { return [] }
    if model.hasPendingStart { return [.newGoal] }
    guard let current = model.current, !current.id.isLearning else {
      return [.newGoal, .savedLearning]
    }
    return [.resume, .newGoal, .savedLearning]
  }

  private func resumeSection(_ current: LabCatalog.SavedSession) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Resume learning").font(.system(size: 22, weight: .medium))
      Text(current.title ?? model.currentLab?.name ?? "Learning")
        .fontWeight(.medium)
        .textSelection(.enabled)
      // Only legacy probes reach this card; a completed one ends at its assessment.
      Text(current.completed
        ? "Your saved starting-point assessment is ready to read."
        : "Return to your saved conversation.")
        .foregroundStyle(.secondary)
      Button("Resume", action: resumeCurrent)
        .buttonStyle(.borderedProminent)
    }
  }

  private func reload() { action = Task { await model.load() } }
  private func start() { action = Task { await model.start() } }
  private func resumeCurrent() { if let current = model.current { resume(current) } }
  private func resume(_ saved: LabCatalog.SavedSession) {
    action = Task { await model.resume(saved) }
  }
}
