import Questions
import SwiftUI

struct LearningIntroductionView: View {
  @Bindable var model: LabEntryModel
  let send: () -> Void
  @State private var goalSelection: TextSelection?

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("What do you want to learn?")
        .font(.system(size: 22, weight: .medium))
      Text(
        "The tutor will clarify your goal and ask one question at a time to find your starting point. No lab is required."
      )
      .textSelection(.enabled)
      Text(
        "Your starting point is saved, then the tutor proposes a route as a map and waits for your approval or changes before teaching with predictions and checks. The tutor sees this conversation and can list your course's labs and read a lab's spec; reading one does not choose it, and any spec it was given stays visible in the conversation. It can also read text files in folders you allow in Settings. It has no execution or research tools."
      )
      .foregroundStyle(.secondary)
      .textSelection(.enabled)
      TextField(
        "Describe what you want to understand", text: $model.openingWords,
        selection: $goalSelection, axis: .vertical
      )
      .textFieldStyle(.roundedBorder)
      .lineLimit(2...6)
      .disabled(model.hasPendingStart)
      // Shift-Return reaches a vertical field as a plain Return, which would submit; insert
      // the new line here. Plain Return still submits through onSubmit.
      .onKeyPress(.return, phases: [.down, .repeat]) { press in
        guard press.modifiers.contains(.shift) else { return .ignored }
        LineBreak.insert(into: &model.openingWords, selection: &goalSelection)
        return .handled
      }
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
