import Connection
import SwiftUI

/// One immutable finished attempt, rendered from its own saved outcome texts. It never joins a
/// result to another course build's lesson outcomes: even matching labels stay separate, and a
/// past attempt opens with exactly the snapshot the backend saved. Gaps are quiet status lines,
/// not wrong answers or a grade.
struct CourseAttemptResultView: View {
  let result: CourseAttemptResult
  var showsHeading = true
  var showsNote = true
  /// Which outcomes' counted answers are open, closed on arrival.
  @State private var expandedOutcomes: Set<Int> = []
  @State private var showsSummary = false
  @State private var showsUnattributed = false

  init(result: CourseAttemptResult, showsHeading: Bool = true, showsNote: Bool = true,
       initiallyExpandedOutcomes: Set<Int> = []) {
    self.result = result
    self.showsHeading = showsHeading
    self.showsNote = showsNote
    _expandedOutcomes = State(initialValue: initiallyExpandedOutcomes)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      if showsHeading {
        Text(CourseAttemptText.heading(result))
          .font(.system(size: 15, weight: .medium))
          .textSelection(.enabled)
      }
      if showsNote {
        Text(result.status == .unscoredLegacy
          ? CourseAttemptText.legacyResult : CourseAttemptText.resultNote)
          .font(.system(size: 14))
          .foregroundStyle(.secondary)
          .fixedSize(horizontal: false, vertical: true)
          .textSelection(.enabled)
      }
      if let gaps = CourseAttemptText.gapSummary(result) {
        Text(gaps)
          .font(.system(size: 14))
          .foregroundStyle(.secondary)
          .textSelection(.enabled)
      }
      outcomeRows
      if let summary = result.tutorSummary {
        summaryDisclosure(summary)
      }
      if !result.unattributed.isEmpty {
        unattributedDisclosure(result.unattributed)
      }
    }
  }

  private var outcomeRows: some View {
    LazyVStack(alignment: .leading, spacing: 16) {
      ForEach(result.outcomes) { outcome in
        VStack(alignment: .leading, spacing: 6) {
          Text(verbatim: outcome.text)
            .font(.system(size: 15))
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
          CourseOutcomeEvidenceRow(
            outcome: outcome, passMark: result.passMark, isExpanded: expansion(outcome.outcome)
          )
        }
      }
    }
  }

  private func summaryDisclosure(_ summary: CourseResultNote) -> some View {
    DisclosureGroup(isExpanded: $showsSummary) {
      Text(verbatim: summary.text)
        .font(.system(size: 14))
        .foregroundStyle(.secondary)
        .fixedSize(horizontal: false, vertical: true)
        .textSelection(.enabled)
        .padding(.top, 8)
    } label: {
      Button { showsSummary.toggle() } label: {
        Text("Opening assessment")
          .font(.system(size: 14))
          .foregroundStyle(.secondary)
          .frame(maxWidth: .infinity, alignment: .leading)
          .contentShape(.rect)
      }
      .buttonStyle(DisclosureLabelButtonStyle())
      .focusable(false)
      .accessibilityHidden(true)
    }
    .accessibilityLabel("Opening assessment")
    .help(
      "Saved from this attempt's opening diagnostic feedback, not a new end-of-lesson assessment."
    )
  }

  private func unattributedDisclosure(_ rows: [CourseEvidenceExcluded]) -> some View {
    let label = CourseEvidenceText.unattributedLabel(rows.count)
    return DisclosureGroup(isExpanded: $showsUnattributed) {
      LazyVStack(alignment: .leading, spacing: 6) {
        ForEach(rows) { row in
          Text(CourseEvidenceText.excludedLine(row))
            .font(.system(size: 14))
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
        }
      }
      .padding(.top, 8)
    } label: {
      Button { showsUnattributed.toggle() } label: {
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

  private func expansion(_ outcome: Int) -> Binding<Bool> {
    Binding(
      get: { expandedOutcomes.contains(outcome) },
      set: { expanded in
        if expanded {
          expandedOutcomes.insert(outcome)
        } else {
          expandedOutcomes.remove(outcome)
        }
      }
    )
  }
}
