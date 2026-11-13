import Connection
import Foundation
import Testing

@testable import Session

struct SavedLearningSectionTests {
  private var calendar: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "America/Los_Angeles")!
    calendar.locale = Locale(identifier: "en_US")
    return calendar
  }
  private let locale = Locale(identifier: "en_US")

  @Test func calendarBucketsUseUpdatedDatesAcrossYearAndDSTBoundaries() {
    let now = calendar.date(from: DateComponents(year: 2026, month: 11, day: 12, hour: 12))!
    let ages = [0, 1, 2, 7, 8, 30, 31, 70, 400]
    let rows = ages.map { age in
      let updated = calendar.date(byAdding: .day, value: -age, to: now)!
      return SavedLearningRow(.init(id: SessionID("id-\(age)"), mechanics: .recall,
                                    createdAt: 0, updatedAt: updated.timeIntervalSince1970 * 1000))
    }
    let sections = SavedLearningSection.sections(rows, relativeTo: now,
                                                 calendar: calendar, locale: locale)
    #expect(sections.map(\.title) == [
      "Today", "Yesterday", "Previous 7 days", "Previous 30 days", "October", "September", "2025",
    ])
    #expect(sections.map { $0.rows.count } == [1, 1, 2, 2, 1, 1, 1])
    #expect(sections.flatMap(\.rows) == rows)
  }

  @Test func idleOlderRowsHaveNoMetaLineButRetainTheFullAccessibleDate() {
    let now = calendar.date(from: DateComponents(year: 2026, month: 11, day: 12, hour: 12))!
    let old = now.addingTimeInterval(-2 * 86400)
    let row = SavedLearningRow(.init(id: SessionID("old"), mechanics: .recall, createdAt: 0,
                                     updatedAt: old.timeIntervalSince1970 * 1000, title: "Goal"))
    #expect(row.compactDate(relativeTo: now, calendar: calendar, locale: locale) == nil)
    #expect(row.accessibilityLabel(relativeTo: now, locale: locale).contains("Updated"))
    let waiting = SavedLearningRow(.init(id: SessionID("waiting"), mechanics: .recall,
                                         createdAt: 0, updatedAt: old.timeIntervalSince1970 * 1000,
                                         waiting: .answer))
    #expect(waiting.compactDate(relativeTo: now, calendar: calendar, locale: locale) == "Tue")
  }

  @Test func todayUsesShortTimeAndFutureClocksStayInToday() {
    let now = calendar.date(from: DateComponents(year: 2026, month: 11, day: 12, hour: 12))!
    func row(_ age: Double) -> SavedLearningRow {
      .init(.init(id: SessionID("row"), mechanics: .recall, createdAt: 0,
                  updatedAt: now.addingTimeInterval(-age).timeIntervalSince1970 * 1000))
    }
    #expect(row(20).compactDate(relativeTo: now, calendar: calendar, locale: locale) == "now")
    #expect(row(60).compactDate(relativeTo: now, calendar: calendar, locale: locale) == "1m")
    #expect(row(3 * 3600).compactDate(relativeTo: now, calendar: calendar, locale: locale) == "3h")
    #expect(SavedLearningSection.sections([row(-86400)], relativeTo: now,
                                          calendar: calendar, locale: locale).first?.id == "today")
  }
}
