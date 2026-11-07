import Connection
import Questions
import SwiftUI

struct LabIntroductionView: View {
  @Bindable var model: LabEntryModel
  let lab: LabCatalog.Lab
  let start: () -> Void
  @State private var goalSelection: TextSelection?

  var body: some View {
    VStack(alignment: .leading, spacing: 28) {
      Text(lab.name).font(.system(size: 22, weight: .medium))
      VStack(alignment: .leading, spacing: 12) {
        Text("Goal").fontWeight(.medium)
        Text(lab.goal.isEmpty ? "This lab has no Goal paragraph in its spec." : lab.goal)
          .textSelection(.enabled)
      }
      Text(
        "The tutor can see the whole selected lab spec and this conversation only. It has no file, execution or research tools. It will check your goal, then ask one question at a time to find what you know and where the gaps are."
      )
      .textSelection(.enabled)
      Text(
        "At the end, you’ll get a saved, read-only starting-point assessment. Planning and teaching come later; this probe does not change your lab spec."
      )
      .textSelection(.enabled)
      VStack(alignment: .leading, spacing: 12) {
        Text("What would you like from this lab?").fontWeight(.medium)
        Text(
          "Optional — a few words is enough. Leave this blank to send the saved legacy lab-start message."
        )
        .foregroundStyle(.secondary).font(.system(size: 14))
        TextField(
          "Your goal for this lab", text: $model.openingWords, selection: $goalSelection,
          axis: .vertical
        )
        .textFieldStyle(.roundedBorder)
        .lineLimit(2...6)
        .disabled(model.hasPendingStart)
        .shiftReturnInsertsLineBreak($model.openingWords, selection: $goalSelection)
        if model.openingWords.count > 4000 {
          Text("Keep your opening under 4,000 characters.").foregroundStyle(.red)
        }
      }
      if !LabCatalog.isStartableLabID(lab.id) {
        Text(
          "This lab cannot start a new probe: its folder name must be at most 200 ASCII letters, digits, dots, underscores or hyphens, beginning with a letter or digit. Choose another lab; saved sessions are unchanged."
        )
        .foregroundStyle(.secondary)
      }
      HStack {
        Button(model.hasPendingStart ? "Retry start" : "Start probe", action: start)
          .buttonStyle(.borderedProminent)
          .disabled(!model.canStart)
        if !model.hasPendingStart { Button("Back", action: model.back) }
      }
      if model.hasPendingStart {
        Text(
          "Your original opening is saved. Recovery checks whether it was accepted before sending anything. No new session or command ID will be substituted."
        )
        .foregroundStyle(.secondary).font(.system(size: 14))
      }
    }
  }
}
