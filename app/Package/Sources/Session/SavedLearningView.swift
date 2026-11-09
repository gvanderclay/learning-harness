import Connection
import SwiftUI

/// The start screen's legacy lab probes. Saved learning is listed in the sidebar only
/// (owner, 2026-11-08; decisions §14).
struct SavedLearningView: View {
  let catalog: LabCatalog
  let resume: (LabCatalog.SavedSession) -> Void
  let select: (LabCatalog.Lab) -> Void
  @State private var showsLegacyProbes = false
  nonisolated static let disclosureTitle = "Legacy lab probes"

  var body: some View {
    VStack(alignment: .leading, spacing: 28) {
      if !catalog.labs.isEmpty {
        DisclosureGroup(isExpanded: $showsLegacyProbes) {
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
        } label: {
          // The native disclosure remains the single keyboard/accessibility control.
          Self.disclosureLabel(isExpanded: $showsLegacyProbes)
            .focusable(false)
            .accessibilityHidden(true)
        }
        .accessibilityLabel(Self.disclosureTitle)
      }
    }
  }

  static func disclosureLabel(isExpanded: Binding<Bool>) -> some View {
    Button { isExpanded.wrappedValue.toggle() } label: {
      Text(Self.disclosureTitle)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(.rect)
    }
    .buttonStyle(DisclosureLabelButtonStyle())
  }
}
