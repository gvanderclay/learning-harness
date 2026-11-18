import Connection
import SwiftUI

/// The window's hideable sidebar (owner, 2026-11-08; decisions §14): courses first, then saved
/// learning newest first, with the window's one selection. Lessons are not sidebar rows.
public struct SavedLearningSidebar: View {
  private let rows: [SavedLearningRow]
  private let loaded: Bool
  private let unavailable: Int
  private let courses: CoursesModel?
  private let delete: ((SessionID) -> Void)?
  private let selection: Binding<SidebarSelection?>
  @State private var deletion: SavedLearningRow?
  @Environment(\.calendar) private var calendar
  @Environment(\.locale) private var locale

  public init(model: LabEntryModel, courses: CoursesModel? = nil,
              selection: Binding<SidebarSelection?>,
              delete: ((SessionID) -> Void)? = nil) {
    self.delete = model.canOpenSaved ? delete : nil
    self.courses = courses
    rows = model.savedRows
    loaded = model.catalog != nil
    unavailable = model.catalog?.unavailableLearningSessions ?? 0
    self.selection = selection
  }

  /// The saved-learning-only form kept for existing callers and tests.
  public init(model: LabEntryModel, selection: Binding<SessionID?>,
              delete: ((SessionID) -> Void)? = nil) {
    self.init(
      model: model,
      courses: nil,
      selection: Binding(
        get: { selection.wrappedValue.map(SidebarSelection.session) },
        set: { value in
          switch value {
          case .session(let id)?: selection.wrappedValue = id
          case .course?, nil: selection.wrappedValue = nil
          }
        }
      ),
      delete: delete
    )
  }

  static let emptyMessage =
    "Learning you start is saved here. Type a goal under “What do you want to learn?” to begin."

  public var body: some View {
    // Relative dates move on without a refetch.
    TimelineView(.everyMinute) { context in
      List(selection: selection) {
        if showsCourses, let courses {
          Section("Courses") {
            if let list = courses.list {
              ForEach(list.courses) { course in
                CourseSidebarRow(
                  course: course, progressUnconfirmed: courses.courseStateUnconfirmed(course.id)
                )
                .tag(SidebarSelection.course(course.id))
              }
              if list.unavailable > 0 {
                Text(
                  "\(list.unavailable) course(s) could not be listed. Existing files were left unchanged."
                )
                .foregroundStyle(.secondary)
                .lineLimit(nil)
                .selectionDisabled()
              }
            }
            if let error = courses.listError {
              Text(error)
                .foregroundStyle(.secondary)
                .lineLimit(nil)
                .selectionDisabled()
            }
          }
        }
        ForEach(SavedLearningSection.sections(rows, relativeTo: context.date,
                                              calendar: calendar, locale: locale)) { section in
          Section(section.title) {
            ForEach(section.rows) { row in
              SavedLearningRowView(row: row, now: context.date)
                .tag(SidebarSelection.session(row.id))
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

  private var showsCourses: Bool {
    guard let courses else { return false }
    if let list = courses.list, !list.courses.isEmpty || list.unavailable > 0 { return true }
    return courses.listError != nil
  }
}

struct CourseSidebarRow: View {
  let course: CourseSummary
  var progressUnconfirmed = false

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(course.goal)
        .lineLimit(2)
        .truncationMode(.tail)
      Text(progressUnconfirmed ? "Progress not yet confirmed"
        : CourseText.lessons(course.lessons, inProgress: course.inProgress))
        .font(.system(size: 11.5))
        .foregroundStyle(.secondary)
        .lineLimit(1)
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(progressUnconfirmed
      ? "\(course.goal), progress not yet confirmed" : Self.label(course))
    .help(progressUnconfirmed ? "\(course.goal), progress not yet confirmed" : Self.label(course))
  }

  static func label(_ course: CourseSummary) -> String {
    "\(course.goal), \(CourseText.lessons(course.lessons, inProgress: course.inProgress))"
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
