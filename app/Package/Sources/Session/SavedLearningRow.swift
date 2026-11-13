import Connection
import Foundation

/// A saved title and compact status; full update wording stays available to accessibility.
public struct SavedLearningRow: Identifiable, Sendable, Equatable {
  public let id: SessionID
  /// Never shortened; the row truncates it visually and accessibility reads all of it.
  public let title: String
  public let status: String?
  public let updated: Date
  let created: Double

  public init(_ saved: LabCatalog.SavedSession) {
    id = saved.id
    title = saved.title ?? "Learning"
    status = saved.waiting.map(Self.status)
    // The backend stores milliseconds since 1970.
    updated = Date(timeIntervalSince1970: saved.updatedAt / 1000)
    created = saved.createdAt
  }

  /// Quiet status wording; stopped replies use Continue, failed replies use Retry reply.
  static func status(_ waiting: LabCatalog.SavedSession.Waiting) -> String {
    switch waiting {
    case .answer: "Your answer"
    case .reply: "Reply stopped"
    case .retry: "Reply failed"
    }
  }

  /// Newest first, as the backend lists them; ties keep a stable order.
  static func rows(_ catalog: LabCatalog?) -> [SavedLearningRow] {
    (catalog?.learningSessions ?? []).map(SavedLearningRow.init).sorted {
      if $0.updated != $1.updated { return $0.updated > $1.updated }
      if $0.created != $1.created { return $0.created > $1.created }
      return $0.id.value < $1.id.value
    }
  }

  /// Complete status and update wording for help/accessibility, not the compact visual line.
  public func detailLines(relativeTo now: Date,
                          locale: Locale = .autoupdatingCurrent) -> [String] {
    [status].compactMap(\.self) + ["Updated " + Self.relative(updated, to: now, locale: locale)]
  }

  public func accessibilityLabel(relativeTo now: Date,
                                 locale: Locale = .autoupdatingCurrent) -> String {
    ([title] + detailLines(relativeTo: now, locale: locale)).joined(separator: ", ")
  }

  /// Only today's rows show a time without a status. Older rows omit the meta line entirely
  /// when idle; status rows pair their text with a localized weekday or date.
  func compactDate(relativeTo now: Date, calendar: Calendar = .autoupdatingCurrent,
                   locale: Locale = .autoupdatingCurrent) -> String? {
    let date = min(updated, now)
    if calendar.isDate(date, inSameDayAs: now) {
      let formatter = DateComponentsFormatter()
      var localizedCalendar = calendar
      localizedCalendar.locale = locale
      formatter.calendar = localizedCalendar
      formatter.unitsStyle = .abbreviated
      formatter.maximumUnitCount = 1
      let elapsed = max(0, now.timeIntervalSince(date)).rounded()
      // Under a minute, the abbreviated formatter says "0m"; the named relative style says "now".
      if elapsed < 60 { return Self.relative(now, to: now, locale: locale) }
      formatter.allowedUnits = elapsed >= 3600 ? [.hour] : [.minute]
      return formatter.string(from: elapsed)
    }
    guard status != nil else { return nil }
    let formatter = DateFormatter()
    formatter.calendar = calendar
    formatter.timeZone = calendar.timeZone
    formatter.locale = locale
    let today = calendar.startOfDay(for: now)
    let week = calendar.date(byAdding: .day, value: -7, to: today) ?? today
    formatter.setLocalizedDateFormatFromTemplate(date >= week ? "EEE" : "MMMd")
    return formatter.string(from: date)
  }

  private static func relative(_ date: Date, to now: Date, locale: Locale) -> String {
    let formatter = RelativeDateTimeFormatter()
    formatter.locale = locale
    formatter.dateTimeStyle = .named
    formatter.unitsStyle = .full
    // A record written by a clock slightly ahead of this Mac reads as now, not the future.
    return formatter.localizedString(for: min(date, now), relativeTo: now)
  }
}
