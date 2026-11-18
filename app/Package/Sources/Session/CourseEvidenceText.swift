import Connection
import Foundation

/// Wording for a lesson attempt's formative outcome evidence, kept apart from the views so
/// every learner-facing phrase and count is testable without rendering. Nothing here decides
/// eligibility, scores or status: each comes from the protected evidence read.
enum CourseEvidenceText {
  static let formative =
    "From this attempt's saved answers. A score counts only the answers listed under its outcome. This formative view can change; it is not a final result or lesson completion."
  static let legacy =
    "This attempt was saved before outcome scoring. Its answers stay in the conversation but are not scored here."
  static let absent = "No attempt yet, so this lesson has no evidence to show."
  static let mismatch =
    "This attempt's evidence does not match the lesson shown, so it is not displayed."

  /// The counted questions and their saved answers belong to this lesson's outcomes only when
  /// each saved outcome text and number is the one the lesson shows. A rebuilt course has its
  /// own attempt, and an attempt is never joined to another lesson's outcomes by index or text.
  static func joins(_ evidence: CourseEvidence, _ detail: CourseLessonDetail) -> Bool {
    guard evidence.status == .observed,
          evidence.session == detail.activeSession,
          evidence.outcomes.count == detail.outcomes.count else { return false }
    return evidence.outcomes.enumerated().allSatisfy { index, outcome in
      outcome.outcome == index + 1 && outcome.text == detail.outcomes[index].text
    }
  }

  static func status(_ status: CourseOutcomeStatus) -> String {
    switch status {
    case .shown: "Shown"
    case .notShown: "Not shown"
    case .unresolved: "Unresolved"
    }
  }

  /// The score and the pass mark, each labelled so the pair cannot read as a fraction, then the
  /// status. The formative note above already says the score is built only from counted answers.
  /// An outcome with no eligible answer has no score; that is absent evidence, not a wrong or
  /// zero answer.
  static func scoreLine(
    _ outcome: CourseEvidenceOutcome, passMark: Double,
    locale: Locale = .autoupdatingCurrent
  ) -> String {
    guard let score = outcome.score else {
      return "No counted answers · \(status(outcome.status))"
    }
    return "Score \(number(score, locale: locale)) · Pass mark \(number(passMark, locale: locale)) · \(status(outcome.status))"
  }

  /// A short, high-level explanation of a status that is not simply below the mark. It never
  /// names a grade, key or private reason.
  static func reasonLine(_ outcome: CourseEvidenceOutcome) -> String? {
    switch outcome.reason {
    case .shown, .belowPassMark, .noEligibleEvidence:
      nil
    case .needsOwnWords:
      "The score meets the pass mark, but no correct answer in your own words is counted."
    case .ownWordsWindowPolicy:
      "The score meets the pass mark, but the correct answer in your own words falls before the five counted answers, so this is unresolved."
    case .unresolvedEvidence:
      "Some answers could not be settled. They neither count nor count against this outcome."
    }
  }

  /// The disclosure's label, or nil when there is nothing to inspect.
  static func disclosureLabel(_ outcome: CourseEvidenceOutcome) -> String? {
    let counted = outcome.window.count
    let excluded = outcome.excluded.count
    var parts: [String] = []
    if counted > 0 {
      parts.append(counted == 1 ? "1 counted answer" : "\(counted) counted answers")
    }
    if excluded > 0 {
      parts.append(excluded == 1 ? "1 excluded answer" : "\(excluded) excluded answers")
    }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }

  /// One counted answer: correctness, format, phase and date, then the exact saved question and
  /// response. Every part is untrusted text and is rendered inertly.
  static func answerMeta(
    _ answer: CourseEvidenceAnswer, locale: Locale = .autoupdatingCurrent,
    timeZone: TimeZone = .autoupdatingCurrent
  ) -> String {
    [
      answer.correct ? "Correct" : "Incorrect",
      answer.format == .ownWords ? "Own words" : "Choice",
      answer.phase == .probe ? "Opening questions" : "Teaching",
      date(answer.answeredDate, locale: locale, timeZone: timeZone),
    ].joined(separator: " · ")
  }

  /// One excluded answer: its high-level reason and when it was answered.
  static func excludedLine(
    _ row: CourseEvidenceExcluded, locale: Locale = .autoupdatingCurrent,
    timeZone: TimeZone = .autoupdatingCurrent
  ) -> String {
    exclusion(row.reason) + " · " + date(row.answeredDate, locale: locale, timeZone: timeZone)
  }

  static func exclusion(_ reason: CourseEvidenceExclusion) -> String {
    switch reason {
    case .skipped: "Skipped"
    case .dontKnowPolicy: "Answered “I don’t know”"
    case .unsupportedResponse: "The response has no scored format"
    case .prediction: "A prediction, not a check"
    case .notAnOutcomeCheck: "Not one of this lesson’s outcomes"
    case .unboundDiagnostic: "Not tied to a saved answer"
    case .supersededBrief: "The question was replaced before you answered"
    case .unsourcedDiagnostic: "The question had no usable source"
    case .judgmentMissing: "Not graded yet"
    case .belowStandard: "Below this lesson’s standard"
    case .hinted: "Answered with a hint"
    case .eligibilityUncertain: "Could not tell whether it was unaided"
    case .partialCreditPolicy: "Partly correct, which this view does not score"
    case .gradeUncertain: "The grade is unclear"
    }
  }

  /// Answers the protected read could not tie to one of the lesson's outcomes.
  static func unattributedLabel(_ count: Int) -> String {
    count == 1 ? "Not tied to an outcome · 1" : "Not tied to an outcome · \(count)"
  }

  private static func number(_ value: Double, locale: Locale) -> String {
    value.formatted(.number.precision(.fractionLength(2)).locale(locale))
  }

  private static func date(_ date: Date, locale: Locale, timeZone: TimeZone) -> String {
    let formatter = DateFormatter()
    formatter.locale = locale
    formatter.timeZone = timeZone
    formatter.dateStyle = .medium
    formatter.timeStyle = .short
    return formatter.string(from: date)
  }
}
