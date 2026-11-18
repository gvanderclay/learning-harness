import Connection
import Foundation

/// Wording for the course page and lesson details, kept apart from the views so it is testable.
enum CourseText {
  /// **N lessons**, with **· K in progress** only when K is above zero.
  static func lessons(_ count: Int, inProgress: Int = 0) -> String {
    let line = count == 1 ? "1 lesson" : "\(count) lessons"
    guard inProgress > 0 else { return line }
    return "\(line) · \(inProgress) in progress"
  }

  /// The prominent button's label. A failed request that could succeed on a retry becomes an
  /// explicit Retry; a refused lesson keeps the state's label and its button is disabled.
  static func startLabel(
    _ action: CourseLessonAction, failure: CourseLessonStartFailure? = nil
  ) -> String {
    if failure?.canRetry == true { return "Retry" }
    switch action {
    case .start: return "Start"
    case .carryOn: return "Carry On"
    case .takeAgain: return "View result"
    }
  }

  static func state(_ state: CourseLessonState) -> String {
    switch state {
    case .notStarted: "Not started"
    case .inProgress: "In progress"
    case .done: "Done"
    case .finishedWithGaps: "Finished with gaps"
    case .needsReview: "Needs review"
    case .claimed: "Already known"
    }
  }

  static func milestoneCounts(_ counts: CourseMilestoneCounts) -> String {
    var parts = ["\(counts.done) of \(counts.total) done"]
    if counts.finishedWithGaps > 0 { parts.append("\(counts.finishedWithGaps) with gaps") }
    if counts.needsReview > 0 { parts.append("\(counts.needsReview) to review") }
    if counts.claimed > 0 { parts.append("\(counts.claimed) marked already known") }
    return parts.joined(separator: " · ")
  }

  static func milestoneActivity(_ count: Int) -> String {
    count == 1 ? "1 active attempt" : "\(count) active attempts"
  }

  static func needsLook(_ count: Int) -> String {
    count == 1 ? "1 lesson needs another look" : "\(count) lessons need another look"
  }

  static let progressUnavailable = "Saved progress is unavailable. You can still read the course."
  static let claimsUnavailable = "Already Known marks are unavailable."
  static let claimLabel = "Mark as Already Known"
  static let undoClaimLabel = "Undo Already Known"
  static let claimHint = "Skip this lesson in recommendations. This doesn’t count toward the milestone."
  static let claimedNote = "You marked this lesson as already known. It doesn’t count toward the milestone."

  static func standingNote(_ detail: CourseLessonDetail) -> String? {
    switch (detail.action, detail.standing) {
    case (.carryOn, .some(.done)):
      "Your earlier evidence still counts while this attempt is in progress."
    case (.carryOn, .some(.finishedWithGaps)):
      "Your earlier result had gaps. Carry on with this attempt to work on them."
    case (.carryOn, .some(.needsReview)):
      "Newer evidence no longer shows every outcome. Carry on with this attempt to review them."
    case (.takeAgain, .some(.needsReview)):
      "Newer evidence no longer shows every outcome. The dated results below are unchanged."
    case (.takeAgain, .some(.done))
      where detail.results.first(where: { $0.session == detail.currentResultSession })?.state
      == .finishedWithGaps:
      "Earlier evidence still counts toward the milestone. The latest attempt’s result is shown below."
    default: nil
    }
  }

  static func built(_ page: CoursePage, locale: Locale = .autoupdatingCurrent) -> String {
    let when = page.builtDate?.formatted(
      .dateTime.day().month(.wide).year().locale(locale)
    ) ?? page.builtAt
    return "Built \(when) from \(sources(page.report.sources))."
  }

  static func cost(_ report: CourseReport, locale: Locale = .autoupdatingCurrent) -> String {
    let amount = report.dollars.formatted(.currency(code: "USD").locale(locale))
    return report.dollarsPartial ? "Cost \(amount) (partial)." : "Cost \(amount)."
  }

  static func leftOut(_ report: CourseReport) -> String? {
    let count = report.leftOut.reduce(0) { $0 + $1.units.count }
    guard count > 0 else { return nil }
    return count == 1 ? "1 unit left out" : "\(count) units left out"
  }

  static func notBuilt(_ report: CourseReport) -> String? {
    let count = report.notBuilt.count
    guard count > 0 else { return nil }
    return count == 1 ? "1 chapter not built" : "\(count) chapters not built"
  }

  /// What the build left for the learner to know, as counts; nil when it left nothing.
  static func issues(_ report: CourseReport) -> String? {
    let failed = report.failed.count
    let moved = report.moved.count
    let gaps = report.gaps.count
    let parts: [String?] = [
      failed == 0 ? nil : "\(lessons(failed)) failed the check",
      leftOut(report),
      notBuilt(report),
      moved == 0 ? nil : "\(lessons(moved)) moved",
      gaps == 0 ? nil : gaps == 1 ? "1 gap" : "\(gaps) gaps",
    ]
    let present = parts.compactMap(\.self)
    return present.isEmpty ? nil : present.joined(separator: " · ")
  }

  /// The line under the recommended lesson's title: what it is, then where it sits.
  static func nextLesson(_ lesson: CourseLessonSummary, part: String, milestone: String) -> String {
    let lead = lesson.action == .carryOn ? "In progress" : "Next lesson"
    return "\(lead) · \(lesson.number) · \(part) · \(milestone)"
  }

  /// A milestone with no sentences still says so, rather than leaving a silent gap.
  static func milestoneSentences(_ sentences: [String]) -> [String] {
    sentences.isEmpty ? ["The builder wrote no sentences for this milestone."] : sentences
  }

  static func lessonLabel(_ id: String, in page: CoursePage?) -> String {
    guard let lesson = page?.lesson(id) else { return id }
    return "\(lesson.number) \(lesson.title)"
  }

  static func moveLine(_ move: CourseMove, in page: CoursePage?) -> String {
    "\(lessonLabel(move.lesson, in: page)) moved after \(lessonLabel(move.after, in: page))"
  }

  private static func sources(_ count: Int) -> String {
    count == 1 ? "1 source" : "\(count) sources"
  }
}
