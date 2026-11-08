import Connection
import SwiftUI

/// A secondary, explicit choice. Nothing here is inferred from the tutor's prose: the
/// learner picks one catalog lab by ID and the tutor then receives its spec.
struct LabChooserView: View {
  let labs: [LabCatalog.Lab]
  /// Why choosing is unavailable right now, or nil.
  let block: String?
  let choose: (String) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text(
        "Choosing a lab gives the tutor that lab's spec and keeps this conversation. Nothing is chosen until you press Use this lab. A session can use one lab."
      )
      .foregroundStyle(.secondary)
      .fixedSize(horizontal: false, vertical: true)
      if let block {
        Label(block, systemImage: "info.circle").foregroundStyle(.secondary)
      }
      if labs.isEmpty {
        ContentUnavailableView(
          "No labs available", systemImage: "books.vertical",
          description: Text(
            "You can keep learning without a lab. Add a lab to your course folder to choose it here."
          )
        )
        .fixedSize(horizontal: false, vertical: true)
      }
      if !labs.isEmpty {
        ScrollView {
          VStack(alignment: .leading, spacing: 16) {
            ForEach(labs) { lab in
              VStack(alignment: .leading, spacing: 4) {
                Text(lab.name).font(.body.weight(.medium))
                Text(lab.goal).foregroundStyle(.secondary)
                  .fixedSize(horizontal: false, vertical: true)
                Button("Use this lab") { choose(lab.id) }
                  .disabled(block != nil || !LabCatalog.isStartableLabID(lab.id))
                  .accessibilityLabel("Use the \(lab.name) lab")
              }
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxHeight: 360)
        .fixedSize(horizontal: false, vertical: true)
      }
    }
    .padding()
    .frame(width: 380, alignment: .leading)
  }
}
