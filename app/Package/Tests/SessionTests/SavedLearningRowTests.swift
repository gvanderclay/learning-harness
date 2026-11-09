import Connection
import AppKit
import Foundation
import SwiftUI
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
    (.some(.retry), .some("Reply failed")),
    (nil, nil),
  ])
  func statusFollowsWaiting(waiting: LabCatalog.SavedSession.Waiting?,
                            status: String?) throws {
    let row = SavedLearningRow(try saved(waiting: waiting))
    #expect(row.status == status)
  }

  @Test func failedReplyUsesTheExistingStatusAndDateLines() throws {
    let waiting = try #require(LabCatalog.SavedSession.Waiting(rawValue: "retry"))
    let row = SavedLearningRow(try saved(waiting: waiting))
    #expect(row.status == "Reply failed")
    #expect(row.detailLines(relativeTo: Self.reference, locale: Self.locale)
      == ["Reply failed", "Updated 2 hours ago"])
    #expect(row.accessibilityLabel(relativeTo: Self.reference, locale: Self.locale)
      == "Understand replication, Reply failed, Updated 2 hours ago")
  }

  /// Status and date are separate lines so each reads in full at the default and narrowest
  /// sidebar widths (owner FYI, 2026-11-07: "Updated 33 sec…").
  @Test func detailPutsStatusAndSystemRelativeDateOnSeparateLines() throws {
    let row = SavedLearningRow(try saved(waiting: .answer))
    #expect(row.detailLines(relativeTo: Self.reference, locale: Self.locale)
      == ["Waiting for your answer", "Updated 2 hours ago"])
  }

  @Test func detailWithoutStatusIsOnlyTheDate() throws {
    let row = SavedLearningRow(try saved())
    #expect(row.detailLines(relativeTo: Self.reference, locale: Self.locale)
      == ["Updated 2 hours ago"])
  }

  @Test func relativeDateIsTheSystemFormattersNamedForm() throws {
    let updated = Self.reference.addingTimeInterval(-26 * 60 * 60)
    let formatter = RelativeDateTimeFormatter()
    formatter.locale = Self.locale
    formatter.dateTimeStyle = .named
    formatter.unitsStyle = .full
    let expected = formatter.localizedString(for: updated, relativeTo: Self.reference)
    let row = SavedLearningRow(try saved(updated: updated))
    #expect(row.detailLines(relativeTo: Self.reference, locale: Self.locale)
      == ["Updated \(expected)"])
    #expect(expected == "yesterday")
  }

  @Test func aClockAheadOfThisMacReadsAsNowNotTheFuture() throws {
    let row = SavedLearningRow(try saved(updated: Self.reference.addingTimeInterval(90)))
    let detail = row.detailLines(relativeTo: Self.reference, locale: Self.locale)
    #expect(detail == ["Updated now"])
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

/// The detail reads in full at the narrowest sidebar (200 pt column, 16 pt cell insets each
/// side, so 168 pt of row), in the real row view with its real fonts.
@MainActor
struct SavedLearningRowFitTests {
  private static let reference = Date(timeIntervalSince1970: 1_800_000_000)
  static let narrowestRowWidth: CGFloat = 200 - 2 * 16

  /// The longest common detail ("Waiting for your answer", "Updated 2 hours ago"), a
  /// seconds-old row like the owner's "Updated 33 sec…", and the other wordings.
  nonisolated static let cases: [(LabCatalog.SavedSession.Waiting?, TimeInterval)] = [
    (.answer, 2 * 60 * 60), (.answer, 33), (.answer, 59 * 60), (.reply, 3 * 7 * 24 * 60 * 60),
    (.retry, 2 * 60 * 60), (nil, 33),
  ]

  @Test(arguments: cases)
  func everyDetailLineFitsTheNarrowestSidebar(waiting: LabCatalog.SavedSession.Waiting?,
                                              age: TimeInterval) throws {
    let saved = LabCatalog.SavedSession(
      id: try .forLearningCreation(createID: UUID()), mechanics: .recall, completed: false,
      createdAt: 1, updatedAt: Self.reference.addingTimeInterval(-age).timeIntervalSince1970 * 1000,
      title: "A", waiting: waiting
    )
    let host = NSHostingView(rootView: SavedLearningRowView(row: .init(saved), now: Self.reference)
      .fixedSize()
      .environment(\.locale, Locale(identifier: "en_US")))
    #expect(host.fittingSize.width <= Self.narrowestRowWidth,
            "The row's widest line needs \(host.fittingSize.width) pt")
  }
}
