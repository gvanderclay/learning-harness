import Connection
import Foundation
import Observation

/// One lesson start's failure: the backend's own message, and whether a retry could succeed.
public struct CourseLessonStartFailure: Equatable, Sendable {
  public let lesson: String
  public let message: String
  /// A refused lesson (422) cannot succeed on a retry, so the page offers none.
  public let canRetry: Bool
  public init(lesson: String, message: String, canRetry: Bool) {
    self.lesson = lesson
    self.message = message
    self.canRetry = canRetry
  }
}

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
  /// The lesson whose start request, or the open after it, is still unfinished.
  public private(set) var startingLesson: String?
  public private(set) var startFailure: CourseLessonStartFailure?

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
  /// Every Start and Carry On button is disabled while a request or an open is unfinished.
  public var isStarting: Bool { startingLesson != nil }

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
    startFailure = nil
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

  /// The one Start/Carry On request. Repeating it is safe, so a second click while the request
  /// or the open after it is unfinished does nothing and never opens a second lesson.
  /// `open` returns false when the returned session could not be shown.
  public func start(
    _ lesson: String, course: CourseID,
    open: @MainActor (SessionID) async -> Bool
  ) async {
    guard startingLesson == nil else { return }
    startingLesson = lesson
    startFailure = nil
    defer { startingLesson = nil }
    do {
      let attempt = try await transport.attempt(course, lesson)
      try Task.checkCancellation()
      switch attempt {
      case .refused(let message):
        startFailure = .init(lesson: lesson, message: message, canRetry: false)
      case .opened(let session):
        guard await open(session) else {
          startFailure = .init(
            lesson: lesson, message: "The lesson could not be opened. Retry.", canRetry: true)
          return
        }
      }
    } catch is CancellationError {
      return
    } catch {
      startFailure = .init(lesson: lesson, message: Self.startMessage(error), canRetry: true)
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

  private static func startMessage(_ error: any Error) -> String {
    switch error {
    case ConnectionFailure.invalid(let text), ConnectionFailure.conflict(let text),
         ConnectionFailure.unavailable(let text): text
    case ConnectionFailure.unauthorized: "Courses are not authorized. Relaunch the app."
    case ConnectionFailure.missing: "The course or lesson is unavailable."
    default: "The lesson could not be started. Retry to reconnect."
    }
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
