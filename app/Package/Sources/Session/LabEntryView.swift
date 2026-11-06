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
          if !model.choosing, let current = model.current, let lab = model.currentLab {
            Text(lab.name).font(.system(size: 22, weight: .medium))
            if !lab.goal.isEmpty { Text(lab.goal).textSelection(.enabled) }
            Text(current
              .completed ? "Your saved starting-point assessment is ready to read." :
              "Return to your saved conversation.")
              .foregroundStyle(.secondary)
            HStack {
              Button("Resume", action: resumeCurrent).buttonStyle(.borderedProminent)
              Button("Choose another lab", action: model.chooseAnother)
            }
          } else {
            Text("Choose a lab").font(.system(size: 22, weight: .medium))
            if catalog.labs.isEmpty {
              Text(
                "No labs found. Add a lab folder with spec.md to the launcher's labs directory, then reload."
              )
              .foregroundStyle(.secondary)
            }
            ForEach(catalog.labs) { lab in
              VStack(alignment: .leading, spacing: 12) {
                Button { model.select(lab) } label: {
                  Text(lab.name).font(.system(size: 16, weight: .medium))
                }
                if !lab.goal.isEmpty { Text(lab.goal).textSelection(.enabled) }
                if let saved = lab.sessions.first {
                  Button(saved.completed ? "Resume saved assessment" : "Resume saved probe") {
                    resume(saved)
                  }
                }
                if lab.unavailableSessions > 0 {
                  Text(
                    "\(lab.unavailableSessions) saved session(s) could not be listed. Existing files were left unchanged."
                  )
                  .font(.system(size: 14)).foregroundStyle(.secondary)
                }
              }
            }
            Button("Reload labs", action: reload)
            if model.current != nil { Button("Back", action: model.back) }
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
