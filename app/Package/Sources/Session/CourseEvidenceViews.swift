import Connection
import SwiftUI

/// One outcome's evidence in a lesson attempt: its score against the pass mark, its status and,
/// when there is anything to inspect, the counted answers and the high-level exclusions behind
/// them. Closed by default so the lesson page stays quiet.
struct CourseOutcomeEvidenceRow: View {
  let outcome: CourseEvidenceOutcome
  let passMark: Double
  @Binding var isExpanded: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(CourseEvidenceText.scoreLine(outcome, passMark: passMark))
        .font(.system(size: 14))
        .foregroundStyle(.secondary)
        .textSelection(.enabled)
      if let reason = CourseEvidenceText.reasonLine(outcome) {
        Text(reason)
          .font(.system(size: 14))
          .foregroundStyle(.secondary)
          .fixedSize(horizontal: false, vertical: true)
          .textSelection(.enabled)
      }
      if let label = CourseEvidenceText.disclosureLabel(outcome) {
        DisclosureGroup(isExpanded: $isExpanded) {
          CourseEvidenceAnswers(outcome: outcome)
            .padding(.top, 8)
        } label: {
          // The whole label toggles, not only the chevron; the native disclosure keeps the
          // keyboard and accessibility behaviour (see the build report's label).
          Button { isExpanded.toggle() } label: {
            Text(label)
              .font(.system(size: 14))
              .foregroundStyle(.secondary)
              .frame(maxWidth: .infinity, alignment: .leading)
              .contentShape(.rect)
          }
          .buttonStyle(DisclosureLabelButtonStyle())
          .focusable(false)
          .accessibilityHidden(true)
        }
        .accessibilityLabel(label)
      }
    }
  }
}

/// The counted answers and exclusions for one outcome. Both lists are lazy so an attempt with
/// hundreds of excluded answers realizes only the rows on screen, and every value is inert text.
struct CourseEvidenceAnswers: View {
  let outcome: CourseEvidenceOutcome

  var body: some View {
    LazyVStack(alignment: .leading, spacing: 14) {
      if !outcome.window.isEmpty {
        Text("Counted answers")
          .font(.system(size: 13, weight: .medium))
          .foregroundStyle(.secondary)
        ForEach(outcome.window) { answer in
          CourseEvidenceAnswerRow(answer: answer)
        }
      }
      if !outcome.excluded.isEmpty {
        Text("Excluded answers")
          .font(.system(size: 13, weight: .medium))
          .foregroundStyle(.secondary)
        ForEach(outcome.excluded) { row in
          Text(CourseEvidenceText.excludedLine(row))
            .font(.system(size: 14))
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
        }
      }
    }
  }
}

/// One counted answer: the tutor-authored question and the learner's saved response, rendered
/// as plain text. Nothing here is evaluated as Markdown or a link.
struct CourseEvidenceAnswerRow: View {
  let answer: CourseEvidenceAnswer

  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      Text(CourseEvidenceText.answerMeta(answer))
        .font(.system(size: 13))
        .foregroundStyle(.secondary)
        .textSelection(.enabled)
      Text(verbatim: answer.question)
        .font(.system(size: 15))
        .fixedSize(horizontal: false, vertical: true)
        .textSelection(.enabled)
      if let details = answer.questionDetails, !details.isEmpty {
        Text(verbatim: details)
          .font(.system(size: 14))
          .foregroundStyle(.secondary)
          .fixedSize(horizontal: false, vertical: true)
          .textSelection(.enabled)
      }
      if !answer.response.isEmpty {
        Text(answer.format == .ownWords ? "Your answer" : "Selected")
          .font(.system(size: 13))
          .foregroundStyle(.secondary)
        ForEach(answer.response.indices, id: \.self) { index in
          Text(verbatim: answer.response[index])
            .font(.system(size: 15))
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
        }
      }
    }
  }
}
