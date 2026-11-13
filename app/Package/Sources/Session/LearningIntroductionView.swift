import Questions
import SwiftUI

struct LearningIntroductionView: View {
  @Bindable var model: LabEntryModel
  let send: () -> Void
  var minimumHeight: CGFloat = 0
  @State private var goalSelection: TextSelection?
  @State private var showsTutorDetails = false
  @FocusState private var goalFocused: Bool
  nonisolated static let disclosureTitle = "How the tutor works"

  /// One line that stays visible; decisions §13 requires the start screen to say this.
  static let capabilitySummary =
    "Reads text files and PDFs in folders you allow in Settings."
  /// The full account, behind a disclosure. Keep it truthful when the tutor's tools change.
  static let capabilityDetails =
    "Your starting point is saved, then the tutor proposes a route as a map and waits for your approval or changes before teaching with predictions and checks. The tutor sees this conversation and can list your course's labs and read a lab's spec; reading one does not choose it, and any spec it was given stays visible in the conversation. It can also read text files and PDFs in folders you allow in Settings. PDF excerpts and rendered pages used by its reader are sent to your selected model provider. Optional search by meaning is local and requires an explicit model download in Settings; PDFs can still be read without it. It has no execution or research tools."

  var body: some View {
    EntryContentLayout(minimumHeight: minimumHeight) {
      introduction
      recovery
    }
  }

  private var introduction: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("What do you want to learn?")
        .font(.system(size: 26, weight: .semibold))
      Text(
        "The tutor clarifies your goal, then asks one question at a time to find your starting point. No lab needed."
      )
      .font(.system(size: 15))
      .foregroundStyle(.secondary)
      .textSelection(.enabled)
      if model.isFirstLearning {
        Text(
          "Your goal guides the tutor: questions to find your starting point, a plan you approve, then teaching one step at a time."
        )
        .textSelection(.enabled)
        .font(.system(size: 14))
        .foregroundStyle(.secondary)
        Text("Type what you want to learn below. No lab is required.")
          .font(.system(size: 14))
          .foregroundStyle(.secondary)
      }
      HStack(alignment: .bottom, spacing: 10) {
        TextField(
          "Describe what you want to understand", text: $model.openingWords,
          selection: $goalSelection, axis: .vertical
        )
        .textFieldStyle(.plain)
        .font(.system(size: 16))
        .focused($goalFocused)
        .lineLimit(2...6)
        .frame(minHeight: 72, alignment: .topLeading)
        .disabled(model.hasPendingStart)
        // Shift-Return reaches a vertical field as a plain Return, which would submit; insert
        // the new line here. Plain Return still submits through onSubmit.
        .shiftReturnInsertsLineBreak($model.openingWords, selection: $goalSelection)
        .onSubmit(send)
        // Matches the session composer's Send. A pending start's recovery stays a named button.
        if !model.hasPendingStart {
          ComposerActionButton(stop: false, enabled: model.canStart, action: send)
            .help("Start learning (Return). Shift-Return inserts a new line.")
        }
      }
      .padding(.leading, 16)
      .padding(.trailing, 10)
      .padding(.vertical, 10)
      .modifier(ComposerSurface(focused: goalFocused))
      .padding(.top, 8)
      ViewThatFits(in: .horizontal) {
        HStack(alignment: .firstTextBaseline, spacing: 14) {
          capabilitySummary.fixedSize()
          Spacer(minLength: 0)
          tutorDisclosure.fixedSize(horizontal: true, vertical: false)
        }
        VStack(alignment: .leading, spacing: 8) {
          capabilitySummary
          tutorDisclosure
        }
      }
    }
  }

  private var recovery: some View {
    VStack(alignment: .leading, spacing: 12) {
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
    }
  }

  private var capabilitySummary: some View {
    Text(Self.capabilitySummary)
      .font(.system(size: 13))
      .foregroundStyle(.secondary)
      .textSelection(.enabled)
      .fixedSize(horizontal: false, vertical: true)
  }

  private var tutorDisclosure: some View {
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
    .font(.system(size: 14))
    .foregroundStyle(.secondary)
    .fixedSize(horizontal: false, vertical: true)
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
