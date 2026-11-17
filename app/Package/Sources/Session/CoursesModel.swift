import Connection
import Foundation
import Observation

/// The course list, one course page and one lesson's details. Each load has its own error and
/// progress state, and an older response never replaces a newer one.
@MainActor @Observable
public final class CoursesModel {
  public private(set) var list: CourseList?
  public private(set) var page: CoursePage?
  public private(set) var detail: CourseLessonDetail?
  public private(set) var listLoading = false
  public private(set) var pageLoading = false
  public private(set) var detailLoading = false
  public private(set) var listError: String?
  public private(set) var pageError: String?
  public private(set) var detailError: String?
  /// The build report is dismissed for this course and build date; the page's menu shows it again.
  public private(set) var reportHidden = false

  private let transport: CoursesTransport
  private let dismissal: CourseReportDismissal
  private var listGeneration = 0
  private var pageGeneration = 0
  private var detailGeneration = 0

  public convenience init(connection: BackendConnection, defaults: UserDefaults = .standard) {
    self.init(transport: .init(connection: connection), dismissal: .init(defaults: defaults))
  }

  init(transport: CoursesTransport, dismissal: CourseReportDismissal = .init()) {
    self.transport = transport
    self.dismissal = dismissal
  }

  public var hasCourses: Bool { !(list?.courses.isEmpty ?? true) }

  public func load() async {
    listGeneration += 1
    let generation = listGeneration
    listLoading = true
    listError = nil
    defer { if generation == listGeneration { listLoading = false } }
    do {
      let loaded = try await transport.list()
      try Task.checkCancellation()
      guard generation == listGeneration else { return }
      list = loaded
    } catch {
      guard generation == listGeneration, !Task.isCancelled else { return }
      listError = Self.message(error, what: "Courses")
    }
  }

  public func loadPage(_ id: CourseID) async {
    pageGeneration += 1
    let generation = pageGeneration
    if page?.id != id { page = nil }
    pageLoading = true
    pageError = nil
    defer { if generation == pageGeneration { pageLoading = false } }
    do {
      let loaded = try await transport.page(id)
      try Task.checkCancellation()
      guard generation == pageGeneration else { return }
      page = loaded
      reportHidden = dismissal.isDismissed(loaded)
    } catch {
      guard generation == pageGeneration, !Task.isCancelled else { return }
      pageError = Self.message(error, what: "The course")
    }
  }

  public func loadLesson(course: CourseID, lesson: String) async {
    detailGeneration += 1
    let generation = detailGeneration
    if detail?.id != lesson { detail = nil }
    detailLoading = true
    detailError = nil
    defer { if generation == detailGeneration { detailLoading = false } }
    do {
      let loaded = try await transport.lesson(course, lesson)
      try Task.checkCancellation()
      guard generation == detailGeneration else { return }
      detail = loaded
    } catch {
      guard generation == detailGeneration, !Task.isCancelled else { return }
      detailError = Self.message(error, what: "The lesson")
    }
  }

  public func dismissReport() {
    guard let page else { return }
    reportHidden = true
    dismissal.dismiss(page)
  }

  public func showReport() {
    guard let page else { return }
    reportHidden = false
    dismissal.show(page)
  }

  private static func message(_ error: any Error, what: String) -> String {
    switch error {
    case ConnectionFailure.invalid(let text), ConnectionFailure.conflict(let text),
         ConnectionFailure.unavailable(let text): text
    case ConnectionFailure.unauthorized: "Courses are not authorized. Relaunch the app."
    case ConnectionFailure.missing: "The course or lesson is unavailable."
    default: "\(what) could not be loaded. Retry to reconnect."
    }
  }
}
