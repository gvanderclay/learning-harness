import Connection
import SwiftUI

struct SavedLearningView: View {
  let catalog: LabCatalog
  let resume: (LabCatalog.SavedSession) -> Void
  let select: (LabCatalog.Lab) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 28) {
      if catalog.unavailableLearningSessions > 0 {
        Text("\(catalog.unavailableLearningSessions) saved learning session(s) could not be listed. Existing files were left unchanged.")
          .font(.system(size: 14)).foregroundStyle(.secondary)
      }
      if !catalog.learningSessions.isEmpty {
        DisclosureGroup("Saved learning") {
          VStack(alignment: .leading, spacing: 12) {
            ForEach(catalog.learningSessions) { saved in
              Button(saved.title ?? "Learning") { resume(saved) }
            }
          }
          .padding(.top, 8)
        }
      }
      if !catalog.labs.isEmpty {
        DisclosureGroup("Legacy lab probes") {
          VStack(alignment: .leading, spacing: 28) {
            ForEach(catalog.labs) { lab in
              VStack(alignment: .leading, spacing: 12) {
                Text(lab.name).fontWeight(.medium)
                ForEach(lab.sessions) { saved in
                  Button(saved.completed ? "Read assessment · \(saved.id.value.prefix(8))" :
                    "Resume probe · \(saved.id.value.prefix(8))") { resume(saved) }
                }
                Button("Start a legacy lab probe") { select(lab) }
                if lab.unavailableSessions > 0 {
                  Text("\(lab.unavailableSessions) saved session(s) could not be listed. Existing files were left unchanged.")
                    .font(.system(size: 14)).foregroundStyle(.secondary)
                }
              }
            }
          }
          .padding(.top, 8)
        }
      }
    }
  }
}
