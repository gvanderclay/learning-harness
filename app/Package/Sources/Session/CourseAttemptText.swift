import Connection
import Foundation

/// The conversation toolbar's finish controls and confirmation, shared by the App target and
/// the lesson page so the two entry points cannot drift.
public enum CourseFinishCopy {
  public static let title = "Finish this lesson?"
  public static let confirmation =
    "This ends the attempt and saves its result. An open question will be left unanswered. You can take the lesson again later."
  public static let button = "Finish Lesson"
  public static let finishing = "Finishing…"
  public static let failureTitle = "Could not finish the lesson"
  public static let backToLesson = "Back to Lesson"
  public static let retry = "Retry"
}

/// Wording for a lesson attempt's finished result, kept apart from the views so every
/// learner-facing phrase and date is testable without rendering. Nothing here computes a
/// status, score or gap: the protected result decides them.
enum CourseAttemptText {
  static let resultTitle = "Attempt result"
  static let resultNote =
    "This result is saved. Taking the lesson again starts a new attempt; this result stays readable."
  static let legacyResult =
    "This attempt was saved before outcome scoring. Its answers are not scored here; its saved outcomes and dates are shown."
  static let finishTitle = CourseFinishCopy.title
  static let finishConfirmation = CourseFinishCopy.confirmation
  static let takeAgainTitle = "Take this lesson again?"
  static let takeAgainConfirmation =
    "A new attempt starts from the beginning. The tutor will start its opening questions, and this finished result stays saved."
  static let oldResultUnavailable =
    "This attempt's saved result could not be loaded. Retry to reconnect."
  static let reloadLesson = "Reload Lesson"
  static let retryResult = "Retry"
  static let pastAttemptsTitle = "Past attempts"

  static func state(_ state: CourseAttemptState) -> String {
    switch state {
    case .done: "Done"
    case .finishedWithGaps: "Finished with gaps"
    }
  }

  static func finishButton(busy: Bool) -> String {
    busy ? "Finishing…" : "Finish Lesson…"
  }

  static func takeAgainButton(busy: Bool) -> String {
    busy ? "Starting…" : "Take Again…"
  }

  /// The dated heading for a result or an attempt summary.
  static func heading(state: CourseAttemptState, finishedAt: Date,
                      locale: Locale = .autoupdatingCurrent,
                      timeZone: TimeZone = .autoupdatingCurrent) -> String {
    "\(self.state(state)) · \(date(finishedAt, locale: locale, timeZone: timeZone))"
  }

  static func heading(_ result: CourseAttemptResult, locale: Locale = .autoupdatingCurrent,
                      timeZone: TimeZone = .autoupdatingCurrent) -> String {
    heading(state: result.state, finishedAt: result.finishedDate, locale: locale,
            timeZone: timeZone)
  }

  /// A past result is identified by its finish date and finished state, never by its attempt
  /// number alone: a rebuilt chain restarts numbering, so two rows can both be attempt 1.
  static func summaryLabel(_ summary: CourseAttemptSummary, locale: Locale = .autoupdatingCurrent,
                           timeZone: TimeZone = .autoupdatingCurrent) -> String {
    heading(state: summary.state, finishedAt: summary.finishedDate, locale: locale,
            timeZone: timeZone)
  }

  /// How many of this result's own outcomes are not shown. nil when every outcome is shown.
  /// A gap is missing evidence, so this line never says wrong or failed.
  static func gapSummary(_ result: CourseAttemptResult) -> String? {
    let gaps = result.gaps.count
    guard gaps > 0 else { return nil }
    if gaps == result.outcomes.count {
      return result.outcomes.count == 1
        ? "Its only outcome is not shown."
        : "None of its \(result.outcomes.count) outcomes are shown."
    }
    return "\(gaps) of \(result.outcomes.count) outcomes not shown"
  }

  static func pastAttemptsLabel(_ count: Int) -> String {
    "\(pastAttemptsTitle) · \(count)"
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
