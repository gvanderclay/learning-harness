import Connection
import Foundation
import Testing
@testable import Session

struct CourseEvidenceTextTests {
  private let locale = Locale(identifier: "en_US")
  private let utc = TimeZone(secondsFromGMT: 0)!
  /// Foundation separates the time from AM/PM with a narrow no-break space.
  private let narrow = "\u{202F}"

  @Test func scoreLinesReadTheMarkAndStatus() {
    #expect(CourseEvidenceText.scoreLine(
      outcome(score: 0.8, status: .notShown, reason: .belowPassMark),
      passMark: 0.9, locale: locale
    ) == "0.80 of 0.90 from counted answers · Not shown")
    #expect(CourseEvidenceText.scoreLine(
      outcome(score: 0.95, status: .shown, reason: .shown), passMark: 0.9, locale: locale
    ) == "0.95 of 0.90 from counted answers · Shown")
    #expect(CourseEvidenceText.scoreLine(
      outcome(score: 0.9, status: .unresolved, reason: .ownWordsWindowPolicy),
      passMark: 0.9, locale: locale
    ) == "0.90 of 0.90 from counted answers · Unresolved")
  }

  @Test func anOutcomeWithoutAnEligibleAnswerHasNoScore() {
    #expect(CourseEvidenceText.scoreLine(
      outcome(score: nil, status: .notShown, reason: .noEligibleEvidence),
      passMark: 0.9, locale: locale
    ) == "No counted answers · Not shown",
    "Absent evidence is not a wrong answer and never reads as 0.00")
    #expect(CourseEvidenceText.scoreLine(
      outcome(score: nil, status: .unresolved, reason: .unresolvedEvidence),
      passMark: 0.9, locale: locale
    ) == "No counted answers · Unresolved")
  }

  @Test func everyStatusAndReasonHasItsOwnExplanation() {
    #expect(CourseEvidenceText.status(.shown) == "Shown")
    #expect(CourseEvidenceText.status(.notShown) == "Not shown")
    #expect(CourseEvidenceText.status(.unresolved) == "Unresolved")
    #expect(CourseEvidenceText.reasonLine(
      outcome(score: 0.95, status: .shown, reason: .shown)
    ) == nil)
    #expect(CourseEvidenceText.reasonLine(
      outcome(score: 0.5, status: .notShown, reason: .belowPassMark)
    ) == nil)
    #expect(CourseEvidenceText.reasonLine(
      outcome(score: nil, status: .notShown, reason: .noEligibleEvidence)
    ) == nil, "The score line already says no counted answers")
    #expect(CourseEvidenceText.reasonLine(
      outcome(score: 1, status: .notShown, reason: .needsOwnWords)
    )
      == "The score meets the pass mark, but no correct answer in your own words is counted.")
    #expect(CourseEvidenceText.reasonLine(
      outcome(score: 1, status: .unresolved, reason: .ownWordsWindowPolicy)
    )
      ==
      "The score meets the pass mark, but the correct answer in your own words falls before the five counted answers, so this is unresolved.")
    #expect(CourseEvidenceText.reasonLine(
      outcome(score: 0.6, status: .unresolved, reason: .unresolvedEvidence)
    )
      == "Some answers could not be settled. They neither count nor count against this outcome.")
  }

  @Test func disclosureLabelsCountWhatCanBeInspected() {
    #expect(CourseEvidenceText.disclosureLabel(
      outcome(score: 0.9, status: .shown, reason: .shown)
    ) == nil)
    #expect(CourseEvidenceText.disclosureLabel(
      outcome(score: 0.9, status: .shown, reason: .shown, window: 1)
    ) == "1 counted answer")
    #expect(CourseEvidenceText.disclosureLabel(
      outcome(score: 0.9, status: .shown, reason: .shown, window: 2, excludedCount: 1)
    ) == "2 counted answers · 1 excluded answer")
    #expect(CourseEvidenceText.disclosureLabel(
      outcome(score: nil, status: .notShown, reason: .noEligibleEvidence, excludedCount: 3)
    ) == "3 excluded answers")
  }

  @Test func aCountedAnswerNamesCorrectnessFormatPhaseAndDate() {
    let own = answer(correct: true, format: .ownWords, phase: .probe, at: 1794907860000)
    #expect(CourseEvidenceText.answerMeta(own, locale: locale, timeZone: utc)
      == "Correct · Own words · Opening questions · Nov 17, 2026 at 9:31\(narrow)AM")
    let choice = answer(correct: false, format: .choice, phase: .teach, at: 1794907980000)
    #expect(CourseEvidenceText.answerMeta(choice, locale: locale, timeZone: utc)
      == "Incorrect · Choice · Teaching · Nov 17, 2026 at 9:33\(narrow)AM")
  }

  @Test func anExcludedAnswerNamesItsReasonAndDate() {
    #expect(CourseEvidenceText.excludedLine(
      excluded(.hinted, at: 1794907980000), locale: locale, timeZone: utc
    ) == "Answered with a hint · Nov 17, 2026 at 9:33\(narrow)AM")
    #expect(CourseEvidenceText.excludedLine(
      excluded(.judgmentMissing, at: 1794907860000), locale: locale, timeZone: utc
    ) == "Not graded yet · Nov 17, 2026 at 9:31\(narrow)AM")
  }

  @Test func everyExclusionReasonReadsAsItsOwnHighLevelSentence() {
    let reasons: [CourseEvidenceExclusion] = [
      .skipped, .dontKnowPolicy, .unsupportedResponse, .prediction, .notAnOutcomeCheck,
      .unboundDiagnostic, .supersededBrief, .unsourcedDiagnostic, .judgmentMissing,
      .belowStandard, .hinted, .eligibilityUncertain, .partialCreditPolicy, .gradeUncertain,
    ]
    let sentences = reasons.map(CourseEvidenceText.exclusion)
    #expect(Set(sentences).count == reasons.count, "Every reason keeps distinct wording")
    #expect(!sentences.contains { $0.isEmpty })
    #expect(CourseEvidenceText.exclusion(.hinted) == "Answered with a hint")
    #expect(CourseEvidenceText.exclusion(.belowStandard) == "Below this lesson’s standard")
    #expect(CourseEvidenceText.exclusion(.prediction) == "A prediction, not a check")
  }

  @Test func unattributedAnswersSayTheyAreNotTiedToAnOutcome() {
    #expect(CourseEvidenceText.unattributedLabel(1) == "Not tied to an outcome · 1")
    #expect(CourseEvidenceText.unattributedLabel(4) == "Not tied to an outcome · 4")
  }

  @Test func evidenceJoinsOnlyTheLessonsOwnOutcomesInOrder() {
    let detail = Self.detail()
    #expect(CourseEvidenceText.joins(Self.observed(detail: detail), detail))
    let changedText = Self.observed(
      detail: detail, texts: ["Describe the two tidal bulges.", "A different line."]
    )
    #expect(!CourseEvidenceText.joins(changedText, detail),
            "Changed outcome text is never joined by position")
    let reordered = Self.observed(
      detail: detail,
      texts: ["Name the force that raises them.", "Describe the two tidal bulges."]
    )
    #expect(!CourseEvidenceText.joins(reordered, detail),
            "Reordered outcomes are never joined by position")
    let oneFewer = Self.observed(detail: detail, texts: ["Describe the two tidal bulges."])
    #expect(!CourseEvidenceText.joins(oneFewer, detail),
            "A different number of outcomes is not joined")
    let legacy = Self.observed(detail: detail, status: .unscoredLegacy)
    #expect(!CourseEvidenceText.joins(legacy, detail),
            "An unscored attempt has no outcomes to join")
  }

  @Test func theNotesSayWhatTheViewIsAndIsNot() {
    #expect(CourseEvidenceText.formative.contains("formative"))
    #expect(CourseEvidenceText.formative.contains("counts only the answers listed"))
    #expect(CourseEvidenceText.formative.contains("not a final result"))
    #expect(CourseEvidenceText.legacy.contains("before outcome scoring"))
    #expect(CourseEvidenceText.absent.contains("No attempt yet"))
    #expect(CourseEvidenceText.mismatch.contains("does not match the lesson"))
  }

  private func outcome(
    score: Double?, status: CourseOutcomeStatus, reason: CourseOutcomeReason,
    window: Int = 0, excludedCount: Int = 0
  ) -> CourseEvidenceOutcome {
    .init(
      outcome: 1, text: "Describe the two tidal bulges.", status: status, reason: reason,
      score: score,
      window: (0..<window).map { index in
        answer(correct: true, format: .choice, phase: .teach, at: 1794907860000 + Double(index))
      },
      excluded: (0..<excludedCount).map { index in
        excluded(.hinted, at: 1794907980000 + Double(index))
      }
    )
  }

  private func answer(
    correct: Bool, format: CourseEvidenceFormat, phase: CourseEvidencePhase, at: Double
  ) -> CourseEvidenceAnswer {
    .init(
      answerRef: "answer:\(at)", questionId: "q-\(at)", answeredAt: at, correct: correct,
      format: format, phase: phase, question: "What raises the two tidal bulges?",
      questionDetails: nil, response: ["The Moon's gravity."]
    )
  }

  private func excluded(_ reason: CourseEvidenceExclusion, at: Double) -> CourseEvidenceExcluded {
    .init(answerRef: "answer:\(at)", questionId: "q-\(at)", answeredAt: at, reason: reason)
  }

  private static func detail() -> CourseLessonDetail {
    .init(
      id: "c1-l1", number: "1.1",
      title: .init(text: "The Moon and the ocean", origin: .builder),
      goal: .init(text: "Explain the bulges.", origin: .builder),
      milestone: .init(id: "m1", name: "Explain the causes", origin: .builder),
      part: .init(id: "part-1", name: "The Moon"),
      outcomes: [
        .init(text: "Describe the two tidal bulges.", origin: .builder),
        .init(text: "Name the force that raises them.", origin: .builder),
      ],
      goodPerformance: nil,
      lab: .none(reason: "No safe measurement."),
      buildsOn: [], references: [], failedCheck: nil, moved: nil, state: .notStarted
    )
  }

  private static func observed(
    detail: CourseLessonDetail, texts: [String]? = nil,
    status: CourseEvidenceStatus = .observed
  ) -> CourseEvidence {
    let rows = texts ?? detail.outcomes.map(\.text)
    return .init(
      status: status, passMark: 0.9,
      outcomes: rows.enumerated().map { index, text in
        .init(outcome: index + 1, text: text, status: .notShown,
              reason: .noEligibleEvidence, score: nil, window: [], excluded: [])
      },
      unattributed: []
    )
  }
}
