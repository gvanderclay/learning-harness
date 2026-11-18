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
    _ state: CourseLessonState, failure: CourseLessonStartFailure? = nil
  ) -> String {
    if failure?.canRetry == true { return "Retry" }
    switch state {
    case .notStarted: return "Start"
    case .inProgress: return "Carry On"
    case .done, .finishedWithGaps: return "View result"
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
    "Next lesson · \(lesson.number) · \(part) · \(milestone)"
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
