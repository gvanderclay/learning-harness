import Connection
import SwiftUI

/// The window's hideable saved-learning sidebar (owner, 2026-11-08; decisions §14): newest
/// first, this window's open session selected. Legacy probes stay on the start screen.
public struct SavedLearningSidebar: View {
  private let rows: [SavedLearningRow]
  private let loaded: Bool
  private let unavailable: Int
  @Binding private var selection: SessionID?

  public init(model: LabEntryModel, selection: Binding<SessionID?>) {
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
        Section("Saved learning") {
          ForEach(rows) { row in
            SavedLearningRowView(row: row, now: context.date).tag(row.id)
          }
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
  }
}

struct SavedLearningRowView: View {
  let row: SavedLearningRow
  let now: Date
  @Environment(\.locale) private var locale

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(row.title)
        .lineLimit(2)
        .truncationMode(.tail)
      ForEach(row.detailLines(relativeTo: now, locale: locale), id: \.self) { line in
        Text(line)
          .font(.subheadline)
          .foregroundStyle(.secondary)
          .lineLimit(1)
      }
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(row.accessibilityLabel(relativeTo: now, locale: locale))
    .help(row.title)
  }
}
