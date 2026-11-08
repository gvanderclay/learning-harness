import Connection
import Foundation

/// One saved-learning row in the sidebar: the full title, then status · "Updated <relative
/// date>" in the system's named relative form (owner, 2026-11-08; decisions §14).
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

  /// Wording shared with the session's own controls: "Continue stopped reply" and the
  /// Learning menu's Continue Stopped Reply.
  static func status(_ waiting: LabCatalog.SavedSession.Waiting) -> String {
    switch waiting {
    case .answer: "Waiting for your answer"
    case .reply: "Reply stopped"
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

  public func detail(relativeTo now: Date, locale: Locale = .autoupdatingCurrent) -> String {
    let date = "Updated " + Self.relative(updated, to: now, locale: locale)
    return status.map { "\($0) · \(date)" } ?? date
  }

  public func accessibilityLabel(relativeTo now: Date,
                                 locale: Locale = .autoupdatingCurrent) -> String {
    ([title] + [status].compactMap(\.self) +
      ["Updated " + Self.relative(updated, to: now, locale: locale)]).joined(separator: ", ")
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
