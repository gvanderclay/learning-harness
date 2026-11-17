import Connection
import Foundation

/// Remembers which course build report the learner dismissed. A new build date shows it again.
struct CourseReportDismissal {
  private let defaults: UserDefaults
  private static let key = "dismissedCourseReports"

  init(defaults: UserDefaults = .standard) { self.defaults = defaults }

  func isDismissed(_ page: CoursePage) -> Bool {
    keys.contains(Self.key(page))
  }

  func dismiss(_ page: CoursePage) {
    update { $0.insert(Self.key(page)) }
  }

  func show(_ page: CoursePage) {
    update { $0.remove(Self.key(page)) }
  }

  private var keys: Set<String> { Set(defaults.stringArray(forKey: Self.key) ?? []) }

  private func update(_ change: (inout Set<String>) -> Void) {
    var current = keys
    change(&current)
    defaults.set(current.sorted(), forKey: Self.key)
  }

  private static func key(_ page: CoursePage) -> String { "\(page.id.value)@\(page.builtAt)" }
}
