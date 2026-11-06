import SwiftUI

struct LearningIntroductionView: View {
  @Bindable var model: LabEntryModel
  let send: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("What do you want to learn?")
        .font(.system(size: 22, weight: .medium))
      Text(
        "The tutor will clarify your goal and ask one question at a time to find your starting point. No lab is required."
      )
      .textSelection(.enabled)
      Text(
        "This version ends with a saved, read-only starting-point assessment. Planning and teaching are not available yet. The tutor sees this conversation only; it has no file, execution or research tools."
      )
      .foregroundStyle(.secondary)
      .textSelection(.enabled)
      TextField("Describe what you want to understand", text: $model.openingWords, axis: .vertical)
        .textFieldStyle(.roundedBorder)
        .lineLimit(2...6)
        .disabled(model.hasPendingStart)
        .onSubmit(send)
      if model.openingWords.count > 4000 {
        Text("Keep your opening to 4,000 characters or fewer.").foregroundStyle(.red)
      }
      Button(model.hasPendingStart ? "Retry start" : "Send", action: send)
        .buttonStyle(.borderedProminent)
        .disabled(!model.canStart)
      if model.hasPendingStart {
        Text(
          "Your exact opening and original IDs are saved. Retry checks acceptance before sending; it never replaces this start."
        )
        .font(.system(size: 14))
        .foregroundStyle(.secondary)
      }
    }
  }
}
