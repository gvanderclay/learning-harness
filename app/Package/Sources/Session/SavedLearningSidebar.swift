import Connection
import SwiftUI

/// The window's hideable saved-learning sidebar (owner, 2026-11-08; decisions §14): newest
/// first, this window's open session selected.
public struct SavedLearningSidebar: View {
  private let rows: [SavedLearningRow]
  private let loaded: Bool
  private let unavailable: Int
  private let delete: ((SessionID) -> Void)?
  @State private var deletion: SavedLearningRow?
  @Binding private var selection: SessionID?
  @Environment(\.calendar) private var calendar
  @Environment(\.locale) private var locale

  public init(model: LabEntryModel, selection: Binding<SessionID?>,
              delete: ((SessionID) -> Void)? = nil) {
    self.delete = model.canOpenSaved ? delete : nil
    rows = model.savedRows
    loaded = model.catalog != nil
    unavailable = model.catalog?.unavailableLearningSessions ?? 0
    _selection = selection
  }

  static let emptyMessage =
    "Learning you start is saved here. Type a goal under “What do you want to learn?” to begin."

  public var body: some View {
    // Relative dates move on without a refetch.
    TimelineView(.everyMinute) { context in
      List(selection: $selection) {
        ForEach(SavedLearningSection.sections(rows, relativeTo: context.date,
                                              calendar: calendar, locale: locale)) { section in
          Section(section.title) {
            ForEach(section.rows) { row in
              SavedLearningRowView(row: row, now: context.date).tag(row.id)
                .contextMenu {
                  Button("Delete…", role: .destructive) { deletion = row }
                    .disabled(delete == nil)
                }
            }
          }
        }
        if rows.isEmpty || unavailable > 0 {
          Section("Saved learning") {
            // Loading and unavailable stay distinct from empty. The sidebar style limits rows
            // to one line; these sentences wrap so they read in full.
            if loaded && rows.isEmpty && unavailable == 0 {
              Text(Self.emptyMessage)
                .foregroundStyle(.secondary)
                .lineLimit(nil)
                .selectionDisabled()
            }
            if unavailable > 0 {
              Text(
                "\(unavailable) saved learning session(s) could not be listed. Existing files were left unchanged."
              )
              .foregroundStyle(.secondary)
              .lineLimit(nil)
              .selectionDisabled()
            }
          }
        }
      }
      .confirmationDialog(Text("Delete \"\(deletion?.title ?? "")\"?"), item: $deletion,
                          titleVisibility: .visible) { row in
        Button("Delete", role: .destructive) { delete?(row.id) }
        Button("Cancel", role: .cancel) {}
      } message: { _ in
        Text(
          "Its conversation, answers and review questions will be deleted. This can’t be undone."
        )
      }
    }
  }
}

struct SavedLearningRowView: View {
  let row: SavedLearningRow
  let now: Date
  @Environment(\.locale) private var locale
  @Environment(\.calendar) private var calendar

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(row.title)
        .lineLimit(2)
        .truncationMode(.tail)
      let date = row.compactDate(relativeTo: now, calendar: calendar, locale: locale)
      if row.status != nil || date != nil {
        HStack(spacing: 5) {
          if let status = row.status {
            Circle().fill(.secondary).frame(width: 6, height: 6).accessibilityHidden(true)
            Text(status)
          }
          Spacer(minLength: 4)
          if let date { Text(date) }
        }
        .font(.system(size: 11.5))
        .foregroundStyle(.secondary)
        .lineLimit(1)
      }
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(row.accessibilityLabel(relativeTo: now, locale: locale))
    .help(row.accessibilityLabel(relativeTo: now, locale: locale))
  }
}
