import Foundation

/// Calendar-day buckets, newest first. Boundaries follow the current calendar and time zone.
struct SavedLearningSection: Identifiable {
  let id: String
  let title: String
  var rows: [SavedLearningRow]

  static func sections(_ rows: [SavedLearningRow], relativeTo now: Date,
                       calendar: Calendar = .autoupdatingCurrent,
                       locale: Locale = .autoupdatingCurrent) -> [Self] {
    let today = calendar.startOfDay(for: now)
    func daysAgo(_ count: Int) -> Date {
      calendar.date(byAdding: .day, value: -count, to: today) ?? today
    }
    let year = calendar.component(.year, from: now)
    var sections: [Self] = []
    for row in rows {
      let date = min(row.updated, now)
      let key: String
      let title: String
      if date >= today {
        key = "today"
        title = String(localized: "Today", locale: locale)
      } else if date >= daysAgo(1) {
        key = "yesterday"
        title = String(localized: "Yesterday", locale: locale)
      } else if date >= daysAgo(7) {
        key = "week"
        title = String(localized: "Previous 7 days", locale: locale)
      } else if date >= daysAgo(30) {
        key = "month"
        title = String(localized: "Previous 30 days", locale: locale)
      } else {
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.locale = locale
        if calendar.component(.year, from: date) == year {
          key = "month-\(calendar.component(.month, from: date))"
          formatter.setLocalizedDateFormatFromTemplate("LLLL")
        } else {
          key = "year-\(calendar.component(.year, from: date))"
          formatter.setLocalizedDateFormatFromTemplate("yyyy")
        }
        title = formatter.string(from: date)
      }
      if sections.last?.id == key {
        sections[sections.count - 1].rows.append(row)
      } else {
        sections.append(Self(id: key, title: title, rows: [row]))
      }
    }
    return sections
  }
}
