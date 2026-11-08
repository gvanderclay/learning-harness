import Connection
import Foundation
import Testing

@testable import Session

/// The sidebar row's words: the full title, the waiting status and "Updated <relative date>"
/// from the system formatter (owner, 2026-11-08; decisions §14).
struct SavedLearningRowTests {
  private static let reference = Date(timeIntervalSince1970: 1_800_000_000)
  private static let locale = Locale(identifier: "en_US")

  private func saved(_ title: String? = "Understand replication",
                     updated: Date = reference.addingTimeInterval(-2 * 60 * 60),
                     waiting: LabCatalog.SavedSession.Waiting? = nil) throws -> LabCatalog
    .SavedSession
  {
    .init(id: try .forLearningCreation(createID: UUID()), mechanics: .recall, completed: false,
          createdAt: 1, updatedAt: updated.timeIntervalSince1970 * 1000, title: title,
          waiting: waiting)
  }

  @Test(arguments: [
    (LabCatalog.SavedSession.Waiting?.some(.answer), String?.some("Waiting for your answer")),
    (.some(.reply), .some("Reply stopped")),
    (nil, nil),
  ])
  func statusFollowsWaiting(waiting: LabCatalog.SavedSession.Waiting?,
                            status: String?) throws {
    let row = SavedLearningRow(try saved(waiting: waiting))
    #expect(row.status == status)
  }

  @Test func detailJoinsStatusAndSystemRelativeDate() throws {
    let row = SavedLearningRow(try saved(waiting: .answer))
    #expect(row.detail(relativeTo: Self.reference, locale: Self.locale)
      == "Waiting for your answer · Updated 2 hours ago")
  }

  @Test func detailWithoutStatusIsOnlyTheDate() throws {
    let row = SavedLearningRow(try saved())
    #expect(row.detail(relativeTo: Self.reference, locale: Self.locale) == "Updated 2 hours ago")
  }

  @Test func relativeDateIsTheSystemFormattersNamedForm() throws {
    let updated = Self.reference.addingTimeInterval(-26 * 60 * 60)
    let formatter = RelativeDateTimeFormatter()
    formatter.locale = Self.locale
    formatter.dateTimeStyle = .named
    formatter.unitsStyle = .full
    let expected = formatter.localizedString(for: updated, relativeTo: Self.reference)
    let row = SavedLearningRow(try saved(updated: updated))
    #expect(row.detail(relativeTo: Self.reference, locale: Self.locale) == "Updated \(expected)")
    #expect(expected == "yesterday")
  }

  @Test func aClockAheadOfThisMacReadsAsNowNotTheFuture() throws {
    let row = SavedLearningRow(try saved(updated: Self.reference.addingTimeInterval(90)))
    let detail = row.detail(relativeTo: Self.reference, locale: Self.locale)
    #expect(!detail.contains("in "))
    #expect(detail == "Updated now")
  }

  @Test func accessibilityReadsTheFullTitleStatusAndDate() throws {
    let long = String(repeating: "A very long saved goal about consistency ", count: 6)
    let row = SavedLearningRow(try saved(long, waiting: .reply))
    #expect(row.title == long, "Truncation is visual only; the title is never shortened")
    #expect(row.accessibilityLabel(relativeTo: Self.reference, locale: Self.locale)
      == "\(long), Reply stopped, Updated 2 hours ago")
  }

  @Test func untitledLearningUsesTheSessionsOwnFallback() throws {
    #expect(SavedLearningRow(try saved(nil)).title == "Learning")
  }
}
