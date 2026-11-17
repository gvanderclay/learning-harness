import Connection
import Foundation

/// Wording for the course page and lesson details, kept apart from the views so it is testable.
enum CourseText {
  static func lessons(_ count: Int) -> String {
    count == 1 ? "1 lesson" : "\(count) lessons"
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
