import Connection
import SwiftUI

/// One course: the next lesson and its Start/Carry On button, the build report, every lesson
/// by milestone, and what was not built. Lesson rows open the full details page.
public struct CoursePageView: View {
  @Bindable private var model: CoursesModel
  private let courseID: CourseID
  private let openLesson: (String) -> Void
  private let startLesson: (String) -> Void
  @State private var action: Task<Void, Never>?
  @State private var loadingShown = false
  @State private var reportExpanded = false
  private let delayLoading: @MainActor (Duration) async throws -> Void
  // Internal diagnostics for offscreen realization tests; never mutates view state.
  private let rowBodyEvaluated: (@MainActor (String) -> Void)?

  public init(model: CoursesModel, courseID: CourseID,
              openLesson: @escaping (String) -> Void,
              startLesson: @escaping (String) -> Void = { _ in }) {
    self.init(model: model, courseID: courseID, openLesson: openLesson,
              startLesson: startLesson, delayLoading: { try await Task.sleep(for: $0) })
  }

  init(model: CoursesModel, courseID: CourseID, openLesson: @escaping (String) -> Void,
       startLesson: @escaping (String) -> Void = { _ in },
       rowBodyEvaluated: (@MainActor (String) -> Void)? = nil,
       delayLoading: @escaping @MainActor (Duration) async throws -> Void) {
    self.model = model
    self.courseID = courseID
    self.openLesson = openLesson
    self.startLesson = startLesson
    self.delayLoading = delayLoading
    self.rowBodyEvaluated = rowBodyEvaluated
  }

  public var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        if let error = model.pageError {
          errorView(error)
        }
        if let page = model.page, page.id == courseID {
          content(page)
        }
      }
      .frame(maxWidth: 980, alignment: .leading)
      .padding(.horizontal, 28)
      .padding(.vertical, 32)
      .frame(maxWidth: .infinity, alignment: .top)
    }
    .background(Color(nsColor: .textBackgroundColor))
    .overlay(alignment: .top) { progress }
    .task(id: courseID) { await model.loadPage(courseID) }
    .task(id: model.pageLoading) {
      loadingShown = false
      guard model.pageLoading else { return }
      try? await delayLoading(.milliseconds(500))
      if !Task.isCancelled { loadingShown = true }
    }
    .onDisappear { action?.cancel() }
  }

  private var progress: some View {
    Group {
      if model.pageLoading && loadingShown {
        ProgressView("Loading course…")
          .controlSize(.small)
          .frame(maxWidth: 980, alignment: .leading)
          .padding(.horizontal, 28)
          .padding(.top, 8)
          .frame(maxWidth: .infinity)
          .allowsHitTesting(false)
      }
    }
  }

  private func errorView(_ error: String) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      Label(error, systemImage: "exclamationmark.triangle")
        .foregroundStyle(.red)
        .textSelection(.enabled)
      Button("Retry") { action = Task { await model.loadPage(courseID) } }
    }
    .padding(.bottom, 28)
  }

  private func content(_ page: CoursePage) -> some View {
    // One page-wide lazy stack: a milestone-sized lazy item containing another lazy stack
    // recreated the entire milestone when scrolling back up (see docs/course-page-scroll-performance.md).
    LazyVStack(alignment: .leading, spacing: 0) {
      VStack(alignment: .leading, spacing: 6) {
        Text(page.goal)
          .font(.system(size: 26, weight: .semibold))
        Text(CourseText.lessons(
          page.lessons.count, inProgress: page.lessons.filter { $0.state == .inProgress }.count
        ))
        .font(.system(size: 14))
        .foregroundStyle(.secondary)
      }
      .textSelection(.enabled)
      if let recommended = page.recommended, let lesson = page.lesson(recommended) {
        nextLesson(page, lesson).padding(.top, 36)
      }
      ForEach(page.milestones) { milestone in
        milestoneSection(page, milestone)
      }
      if !page.report.notBuilt.isEmpty {
        notBuilt(page.report.notBuilt).padding(.top, 36)
      }
      if !model.reportHidden {
        buildReport(page).padding(.top, 36)
      }
    }
  }

  private func nextLesson(_ page: CoursePage, _ lesson: CourseLessonSummary) -> some View {
    VStack(alignment: .leading, spacing: 14) {
      Button { openLesson(lesson.id) } label: {
        VStack(alignment: .leading, spacing: 4) {
          Text(lesson.title)
            .font(.system(size: 20, weight: .medium))
            .multilineTextAlignment(.leading)
          Text(CourseText.nextLesson(
            lesson, part: page.partName(lesson.part),
            milestone: page.milestoneName(lesson.milestone)
          ))
          .font(.system(size: 14))
          .foregroundStyle(.secondary)
          .multilineTextAlignment(.leading)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .help("Open lesson details")
      if lesson.state.isFinished {
        Button("View result", systemImage: "checkmark.seal") { openLesson(lesson.id) }
          .buttonStyle(.bordered)
          .controlSize(.large)
          .help("Open this lesson's finished result and past attempts.")
      } else {
        CourseStartButton(state: lesson.state, busy: model.isMutating,
                          failure: failure(for: lesson.id)) { startLesson(lesson.id) }
          .controlSize(.large)
      }
    }
  }

  /// A failure belongs to the lesson it names; another lesson's page keeps the plain button.
  private func failure(for lesson: String) -> CourseLessonStartFailure? {
    model.startFailure.flatMap { $0.lesson == lesson ? $0 : nil }
  }

  /// The account of the build is the page's last section and starts closed: it is about how
  /// the course was made, not what to learn next. Its whole label opens it.
  private func buildReport(_ page: CoursePage) -> some View {
    let report = page.report
    return HStack(alignment: .firstTextBaseline) {
      DisclosureGroup(isExpanded: $reportExpanded) {
        VStack(alignment: .leading, spacing: 6) {
          Text("\(CourseText.built(page)) \(CourseText.cost(report))")
          if let issues = CourseText.issues(report) {
            Text(issues)
          }
          reportDetails(page).padding(.top, 8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 8)
      } label: {
        // The native disclosure remains the single keyboard/accessibility control.
        Button { reportExpanded.toggle() } label: {
          Text("Build report")
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(.primary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(.rect)
        }
        .buttonStyle(DisclosureLabelButtonStyle())
        .focusable(false)
        .accessibilityHidden(true)
      }
      .accessibilityLabel("Build report")
      if reportExpanded {
        Button("Dismiss build report", systemImage: "xmark") { model.dismissReport() }
          .labelStyle(.iconOnly)
          .buttonStyle(.borderless)
          .help("Dismiss the build report. Build Report in the More menu shows it again.")
      }
    }
    .font(.system(size: 14))
    .foregroundStyle(.secondary)
    .textSelection(.enabled)
    .frame(maxWidth: 640, alignment: .leading)
  }

  private func reportDetails(_ page: CoursePage) -> some View {
    let report = page.report
    return VStack(alignment: .leading, spacing: 14) {
      if !report.failed.isEmpty {
        reportGroup("Failed the check") {
          ForEach(report.failed, id: \.lesson) { failed in
            reportItem(CourseText.lessonLabel(failed.lesson, in: page), failed.reason)
          }
        }
      }
      if !report.moved.isEmpty {
        reportGroup("Moved") {
          ForEach(Array(report.moved.enumerated()), id: \.offset) { _, move in
            reportItem(CourseText.moveLine(move, in: page), move.reason)
          }
        }
      }
      if !report.gaps.isEmpty {
        reportGroup("Gaps") {
          ForEach(report.gaps, id: \.self) { Text($0).foregroundStyle(.primary) }
        }
      }
    }
  }

  private func reportGroup(
    _ title: String, @ViewBuilder items: () -> some View
  ) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(title)
        .font(.system(size: 14, weight: .medium))
        .foregroundStyle(.primary)
      items()
    }
  }

  private func reportItem(_ line: String, _ reason: String) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(line).foregroundStyle(.primary)
      Text(reason)
    }
  }

  private func milestoneSection(_ page: CoursePage, _ milestone: CourseMilestone) -> some View {
    let lessons = milestone.lessons.compactMap(page.lesson)
    let moved = Set(page.report.moved.map(\.lesson))
    // Section exposes each lesson directly to the page's lazy stack; a whole milestone
    // must not be one estimated-height lazy item.
    return Section {
      ForEach(Array(lessons.enumerated()), id: \.element.id) { index, lesson in
        VStack(spacing: 0) {
          CourseLessonRow(lesson: lesson, part: page.partName(lesson.part),
                          moved: moved.contains(lesson.id), bodyEvaluated: rowBodyEvaluated) {
            openLesson(lesson.id)
          }
          if index < lessons.count - 1 { Divider() }
        }
      }
    } header: {
      VStack(alignment: .leading, spacing: 4) {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Text(milestone.name).font(.system(size: 17, weight: .semibold))
          Text(CourseText.lessons(
            lessons.count, inProgress: lessons.filter { $0.state == .inProgress }.count
          ))
          .font(.system(size: 13))
          .foregroundStyle(.secondary)
        }
        ForEach(CourseText.milestoneSentences(milestone.sentences), id: \.self) { sentence in
          Text(sentence)
            .font(.system(size: 14))
            .foregroundStyle(.secondary)
        }
      }
      .padding(.top, 36)
      .padding(.bottom, 10)
    }
  }

  private func notBuilt(_ chapters: [CourseNotBuilt]) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      Text("Not built").font(.system(size: 17, weight: .semibold))
      ForEach(chapters) { chapter in
        VStack(alignment: .leading, spacing: 2) {
          Text("Chapter \(chapter.chapter) · \(chapter.title)")
            .font(.system(size: 15))
          Text(chapter.reason)
            .font(.system(size: 14))
            .foregroundStyle(.secondary)
        }
      }
    }
    .textSelection(.enabled)
  }
}

struct CourseLessonRow: View {
  let lesson: CourseLessonSummary
  let part: String
  let moved: Bool
  var bodyEvaluated: (@MainActor (String) -> Void)? = nil
  let open: () -> Void

  var body: some View {
    let _ = bodyEvaluated?(lesson.id)
    Button(action: open) {
      ViewThatFits(in: .horizontal) {
        inline.frame(minWidth: 520)
        stacked
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .contentShape(Rectangle())
      .padding(.vertical, 9)
    }
    .buttonStyle(.plain)
    .help("Open lesson details")
    .accessibilityLabel(Self.label(lesson, part: part, moved: moved))
  }

  /// Marks follow the title, so the part names share one trailing edge whatever a row carries.
  private var inline: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      number
      title.lineLimit(1)
      marks
      Spacer(minLength: 12)
      partName
    }
  }

  private var stacked: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      number
      VStack(alignment: .leading, spacing: 4) {
        title.lineLimit(2)
        HStack(spacing: 10) {
          partName
          marks
        }
      }
    }
  }

  private var title: some View {
    Text(lesson.title)
      .font(.system(size: 15))
      .multilineTextAlignment(.leading)
  }

  private var number: some View {
    Text(lesson.number)
      .font(.system(size: 13).monospacedDigit())
      .foregroundStyle(.secondary)
      .frame(minWidth: 28, alignment: .leading)
  }

  private var partName: some View {
    Text(part)
      .font(.system(size: 13))
      .foregroundStyle(.secondary)
      .lineLimit(1)
  }

  private var marks: some View {
    HStack(spacing: 6) {
      if lesson.state == .inProgress {
        Label("In progress", systemImage: "circle.lefthalf.filled")
          .labelStyle(.titleAndIcon)
          .foregroundStyle(.tint)
      }
      if lesson.state == .done {
        Label("Done", systemImage: "checkmark.circle")
          .labelStyle(.titleAndIcon)
          .foregroundStyle(.tint)
      }
      if lesson.state == .finishedWithGaps {
        Label("Finished with gaps", systemImage: "checkmark.circle")
          .labelStyle(.titleAndIcon)
      }
      if lesson.hasLab {
        Image(systemName: "testtube.2")
          .help("Has a lab")
          .accessibilityLabel("Has a lab")
      }
      if lesson.failedCheck {
        Image(systemName: "exclamationmark.triangle")
          .foregroundStyle(.red)
          .help("Failed the check")
          .accessibilityLabel("Failed the check")
      }
      if moved {
        Image(systemName: "arrow.turn.down.right")
          .help("Moved out of the source order")
          .accessibilityLabel("Moved out of the source order")
      }
    }
    .font(.system(size: 12))
    .foregroundStyle(.secondary)
    .accessibilityHidden(true)
  }

  static func label(_ lesson: CourseLessonSummary, part: String, moved: Bool) -> String {
    var parts = ["\(lesson.number) \(lesson.title)", part]
    if lesson.state == .inProgress { parts.append("in progress") }
    if lesson.state == .done { parts.append("done") }
    if lesson.state == .finishedWithGaps { parts.append("finished with gaps") }
    if lesson.hasLab { parts.append("has a lab") }
    if lesson.failedCheck { parts.append("failed the check") }
    if moved { parts.append("moved out of the source order") }
    return parts.joined(separator: ", ")
  }
}
