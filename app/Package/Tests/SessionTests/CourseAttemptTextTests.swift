import Connection
import Foundation
import Testing
@testable import Session

struct CourseAttemptTextTests {
  private static let locale = Locale(identifier: "en_US")
  private static let timeZone = TimeZone(identifier: "UTC")!
  private static let session = SessionID("learning_" + String(repeating: "a", count: 32))

  @Test func doneAndFinishedWithGapsAreNamedAsStatesNotGrades() {
    #expect(CourseAttemptText.state(.done) == "Done")
    #expect(CourseAttemptText.state(.finishedWithGaps) == "Finished with gaps")
  }

  @Test func headingsDateTheImmutableResult() {
    let result = Self.result(state: .finishedWithGaps)
    #expect(CourseAttemptText.heading(
      result, locale: Self.locale, timeZone: Self.timeZone
    ) == "Finished with gaps · Nov 18, 2026 at 11:06\u{202F}AM")
    #expect(CourseAttemptText.summaryLabel(
      .init(session: Self.session, attempt: 2, finishedAt: result.finishedAt, state: .done),
      locale: Self.locale, timeZone: Self.timeZone
    ) == "Done · Nov 18, 2026 at 11:06\u{202F}AM",
    "A past row is dated by its result, not by a bare attempt number")
  }

  @Test func gapSummaryCountsOnlyUnshownOutcomes() {
    let twoOfThree = Self.result(outcomes: [
      Self.outcome(1, .shown, .shown),
      Self.outcome(2, .notShown, .belowPassMark),
      Self.outcome(3, .unresolved, .unresolvedEvidence),
    ])
    #expect(CourseAttemptText.gapSummary(twoOfThree) == "2 of 3 outcomes not shown")
    let none = Self.result(outcomes: [Self.outcome(1, .shown, .shown)])
    #expect(CourseAttemptText.gapSummary(none) == nil)
    let all = Self.result(outcomes: [
      Self.outcome(1, .notShown, .noEligibleEvidence),
      Self.outcome(2, .unresolved, .unresolvedEvidence),
    ])
    #expect(CourseAttemptText.gapSummary(all) == "None of its 2 outcomes are shown.")
    let one = Self.result(outcomes: [Self.outcome(1, .notShown, .noEligibleEvidence)])
    #expect(CourseAttemptText.gapSummary(one) == "Its only outcome is not shown.")
  }

  @Test func pastAttemptsAreCountedAndDated() {
    #expect(CourseAttemptText.pastAttemptsLabel(1) == "Past attempts · 1")
    #expect(CourseAttemptText.pastAttemptsLabel(3) == "Past attempts · 3")
  }

  @Test func finishAndTakeAgainCopySayWhatIsSavedAndWhatIsNew() {
    #expect(CourseFinishCopy.button == "Finish Lesson")
    #expect(CourseFinishCopy.title == "Finish this lesson?")
    #expect(CourseFinishCopy.confirmation.contains("An open question will be left unanswered"))
    #expect(CourseFinishCopy.confirmation.contains("saves its result"))
    #expect(CourseAttemptText.takeAgainConfirmation.contains("starts from the beginning"))
    #expect(CourseAttemptText.takeAgainConfirmation.contains("stays saved"))
    #expect(CourseAttemptText.resultNote.contains("stays readable"))
    #expect(CourseAttemptText.finishButton(busy: false) == "Finish Lesson…")
    #expect(CourseAttemptText.finishButton(busy: true) == "Finishing…")
    #expect(CourseAttemptText.takeAgainButton(busy: false) == "Take Again…")
    #expect(CourseAttemptText.takeAgainButton(busy: true) == "Starting…")
  }

  @Test func gapsNeverReadAsWrongOrFailedAnswers() {
    let result = Self.result(outcomes: [
      Self.outcome(1, .notShown, .belowPassMark),
      Self.outcome(2, .unresolved, .ownWordsWindowPolicy),
    ])
    let lines = [
      CourseAttemptText.gapSummary(result),
      CourseAttemptText.resultNote,
      CourseAttemptText.legacyResult,
    ].compactMap(\.self).joined(separator: " ").lowercased()
    #expect(!lines.contains("wrong"))
    #expect(!lines.contains("failed"))
    #expect(!lines.contains("fail"))
  }

  @Test func anEarlierUnscoredResultIsNamedWithoutInventedScores() {
    #expect(CourseAttemptText.legacyResult.contains("not scored here"))
  }

  private static func result(
    state: CourseAttemptState = .finishedWithGaps,
    outcomes: [CourseEvidenceOutcome]? = nil
  ) -> CourseAttemptResult {
    CourseAttemptResult(
      session: session, attempt: 1, finishedAt: 1_795_000_000_000, state: state,
      passMark: 0.9,
      outcomes: outcomes ?? [
        .init(outcome: 1, text: "Explain an invariant.", status: .shown, reason: .shown,
              score: 0.95, window: [], excluded: []),
        .init(outcome: 2, text: "Name the trade-off.", status: .unresolved,
              reason: .unresolvedEvidence, score: nil, window: [], excluded: []),
      ],
      unattributed: [], status: .observed, tutorSummary: nil
    )
  }

  private static func outcome(
    _ number: Int, _ status: CourseOutcomeStatus, _ reason: CourseOutcomeReason
  ) -> CourseEvidenceOutcome {
    .init(outcome: number, text: "Outcome \(number).", status: status, reason: reason,
          score: nil, window: [], excluded: [])
  }
}
