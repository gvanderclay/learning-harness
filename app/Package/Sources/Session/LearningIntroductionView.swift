import Questions
import SwiftUI

struct LearningIntroductionView: View {
  @Bindable var model: LabEntryModel
  let send: () -> Void
  @State private var goalSelection: TextSelection?
  @State private var showsTutorDetails = false
  nonisolated static let disclosureTitle = "How the tutor works"

  /// One line that stays visible; decisions §13 requires the start screen to say this.
  static let capabilitySummary =
    "The tutor reads text files and PDFs in folders you allow in Settings; no execution or research tools."
  /// The full account, behind a disclosure. Keep it truthful when the tutor's tools change.
  static let capabilityDetails =
    "Your starting point is saved, then the tutor proposes a route as a map and waits for your approval or changes before teaching with predictions and checks. The tutor sees this conversation and can list your course's labs and read a lab's spec; reading one does not choose it, and any spec it was given stays visible in the conversation. It can also read text files and PDFs in folders you allow in Settings. PDF excerpts and rendered pages used by its reader are sent to your selected model provider. Optional search by meaning is local and requires an explicit model download in Settings; PDFs can still be read without it. It has no execution or research tools."

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("What do you want to learn?")
        .font(.system(size: 22, weight: .medium))
      if model.isFirstLearning {
        Text(
          "Your goal guides the tutor: questions to find your starting point, a plan you approve, then teaching one step at a time."
        )
        .textSelection(.enabled)
        Text("Type what you want to learn below. No lab is required.")
      } else {
        Text(
          "The tutor will clarify your goal and ask one question at a time to find your starting point. No lab is required."
        )
        .textSelection(.enabled)
      }
      HStack(alignment: .bottom, spacing: 12) {
        TextField(
          "Describe what you want to understand", text: $model.openingWords,
          selection: $goalSelection, axis: .vertical
        )
        .textFieldStyle(.roundedBorder)
        .lineLimit(2...6)
        .disabled(model.hasPendingStart)
        // Shift-Return reaches a vertical field as a plain Return, which would submit; insert
        // the new line here. Plain Return still submits through onSubmit.
        .shiftReturnInsertsLineBreak($model.openingWords, selection: $goalSelection)
        .onSubmit(send)
        // Matches the session composer's Send. A pending start's recovery stays a named button.
        if !model.hasPendingStart {
          Button("Send", systemImage: "arrow.up", action: send)
            .labelStyle(.iconOnly)
            .help("Start learning (Return). Shift-Return inserts a new line.")
            .disabled(!model.canStart)
        }
      }
      if model.openingWords.count > 4000 {
        Text("Keep your opening to 4,000 characters or fewer.").foregroundStyle(.red)
      }
      if model.hasPendingStart {
        Button("Retry start", action: send)
          .buttonStyle(.borderedProminent)
          .disabled(!model.canStart)
        Text(
          "Your exact opening and original IDs are saved. Retry checks acceptance before sending; it never replaces this start."
        )
        .font(.system(size: 14))
        .foregroundStyle(.secondary)
      }
      VStack(alignment: .leading, spacing: 8) {
        Text(Self.capabilitySummary)
          .foregroundStyle(.secondary)
          .textSelection(.enabled)
        DisclosureGroup(isExpanded: $showsTutorDetails) {
          Text(Self.capabilityDetails)
            .foregroundStyle(.secondary)
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 8)
        } label: {
          // The native disclosure remains the single keyboard/accessibility control.
          Self.disclosureLabel(isExpanded: $showsTutorDetails)
            .focusable(false)
            .accessibilityHidden(true)
        }
        .accessibilityLabel(Self.disclosureTitle)
      }
      .font(.system(size: 14))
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
