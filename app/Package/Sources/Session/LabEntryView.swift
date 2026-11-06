import Connection
import SwiftUI

public struct LabEntryView: View {
  @Bindable private var model: LabEntryModel
  @State private var action: Task<Void, Never>?

  public init(model: LabEntryModel) { self.model = model }

  public var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 28) {
        if let error = model.error {
          Label(error, systemImage: "exclamationmark.triangle")
            .foregroundStyle(.red)
            .textSelection(.enabled)
          Button("Retry", action: reload)
        }
        if model.busy {
          ProgressView(model.hasPendingStart ? "Restoring your start…" : "Loading…")
        }
        if let lab = model.selected {
          LabIntroductionView(model: model, lab: lab, start: start)
        } else if let catalog = model.catalog {
          LearningIntroductionView(model: model, send: start)
          if !model.hasPendingStart {
            if let current = model.current {
              VStack(alignment: .leading, spacing: 12) {
                Text("Resume learning").font(.system(size: 22, weight: .medium))
                Text(current.title ?? model.currentLab?.name ?? "Learning")
                  .textSelection(.enabled)
                // Only a legacy probe ends at its assessment; learning continues with the tutor.
                Text(current.completed && !current.id.isLearning
                  ? "Your saved starting-point assessment is ready to read."
                  : "Return to your saved conversation.")
                  .foregroundStyle(.secondary)
                Button("Resume", action: resumeCurrent)
              }
            }
            SavedLearningView(catalog: catalog, resume: resume, select: model.select)
            Button("Reload learning", action: reload)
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
    .onDisappear { action?.cancel() }
  }

  private func reload() { action = Task { await model.load() } }
  private func start() { action = Task { await model.start() } }
  private func resumeCurrent() { if let current = model.current { resume(current) } }
  private func resume(_ saved: LabCatalog.SavedSession) {
    action = Task { await model.resume(saved) }
  }
}
