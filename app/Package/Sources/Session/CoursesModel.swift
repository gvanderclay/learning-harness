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

/// What the page can do after a finish or retake request fails. A retry repeats the same saved
/// intent; a reload reads the authoritative lesson state; dismiss only clears the message.
public enum CourseAttemptRecovery: Equatable, Sendable {
  case retry
  case reloadLesson
  case dismiss
}

public struct CourseFinishFailure: Equatable, Sendable {
  public let lesson: String
  public let message: String
  public let recovery: CourseAttemptRecovery
  public init(lesson: String, message: String, recovery: CourseAttemptRecovery) {
    self.lesson = lesson
    self.message = message
    self.recovery = recovery
  }
}

public struct CourseRetakeFailure: Equatable, Sendable {
  public let lesson: String
  public let message: String
  public let recovery: CourseAttemptRecovery
  public init(lesson: String, message: String, recovery: CourseAttemptRecovery) {
    self.lesson = lesson
    self.message = message
    self.recovery = recovery
  }
}

/// One lesson's protected evidence read. An attempt that does not exist yet (404) is `absent`,
/// which is different from an outcome with no answered evidence.
public enum CourseEvidenceRead: Equatable, Sendable {
  /// The lesson has no saved attempt (404): it was not started, or this course build's attempt
  /// is new. This is not an outcome with no answered evidence.
  case absent
  case loaded(CourseEvidence)
  case failed(String)
}

/// The course list, one course page and one lesson's details, each with its own evidence read.
/// Every load has its own error and progress state, and an older response never replaces a newer
/// one, whichever lesson or course it was for.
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
  /// The lesson whose evidence was last requested, and that lesson's read. A late response for
  /// an earlier lesson can never be shown beside the lesson on screen.
  public private(set) var evidenceLesson: String?
  public private(set) var evidence: CourseEvidenceRead?
  public private(set) var evidenceLoading = false
  /// The build report is dismissed for this course and build date; the page's menu shows it again.
  public private(set) var reportHidden = false
  /// The lesson whose start request, or the open after it, is still unfinished.
  public private(set) var startingLesson: String?
  public private(set) var startFailure: CourseLessonStartFailure?
  /// The lesson whose explicit Finish request is unfinished.
  public private(set) var finishingLesson: String?
  public private(set) var finishFailure: CourseFinishFailure?
  /// The lesson whose explicit Take Again request, or the open after it, is unfinished.
  public private(set) var retakingLesson: String?
  public private(set) var retakeFailure: CourseRetakeFailure?
  private(set) var changingClaim = false
  private(set) var claimFailure: String?
  /// Results read for the lesson on screen, keyed by the sealed attempt's own session id.
  public private(set) var attemptResults: [SessionID: CourseAttemptResult] = [:]
  public private(set) var loadingResultSessions: Set<SessionID> = []
  public private(set) var resultErrors: [SessionID: String] = [:]

  private let transport: CoursesTransport
  private let dismissal: CourseReportDismissal
  private var listGeneration = 0
  private var pageGeneration = 0
  private var detailGeneration = 0
  private var evidenceGeneration = 0
  private var detailScope: CourseLessonRoute?
  private var evidenceScope: CourseLessonRoute?
  private var evidenceSession: SessionID?
  private var claimRefreshVersions: [CourseID: Int] = [:]
  private var finishIntent: FinishIntent?
  private var retakeIntent: RetakeIntent?
  private var resultScope: CourseLessonRoute?
  private var resultEpoch = 0

  private struct FinishIntent: Equatable, Sendable {
    let course: CourseID
    let lesson: String
    let session: SessionID
    let revision: Int
  }

  private struct RetakeIntent: Equatable, Sendable {
    let course: CourseID
    let lesson: String
    let predecessor: SessionID
    var successor: SessionID
  }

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
  public var isFinishing: Bool { finishingLesson != nil }
  public var isRetaking: Bool { retakingLesson != nil }
  /// Serialize actions in this window; Already Known never overlaps with an attempt action.
  public var isMutating: Bool { isStarting || isFinishing || isRetaking || changingClaim }

  func claimRefreshVersion(for course: CourseID) -> Int {
    claimRefreshVersions[course, default: 0]
  }

  func detail(for route: CourseLessonRoute) -> CourseLessonDetail? {
    detailScope == route ? detail : nil
  }

  func evidence(for route: CourseLessonRoute, session: SessionID?) -> CourseEvidenceRead? {
    evidenceScope == route && evidenceSession == session ? evidence : nil
  }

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
    finishFailure = nil
    retakeFailure = nil
    finishIntent = nil
    retakeIntent = nil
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
    let route = CourseLessonRoute(course: course, lesson: lesson)
    if detailScope != route {
      detail = nil
      detailScope = route
    }
    useResultScope(course, lesson)
    detailLoading = true
    detailError = nil
    claimFailure = nil
    finishFailure = nil
    retakeFailure = nil
    finishIntent = nil
    retakeIntent = nil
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

  /// Reads one lesson's evidence. The details page asks for the lesson it shows; the course
  /// page never does. An absent attempt (404) is `absent`, not an error: the lesson has not
  /// been started, or this rebuilt course has its own attempt without evidence.
  public func loadEvidence(course: CourseID, lesson: String, session: SessionID? = nil) async {
    evidenceGeneration += 1
    let generation = evidenceGeneration
    let route = CourseLessonRoute(course: course, lesson: lesson)
    if evidenceScope != route || evidenceSession != session {
      evidenceScope = route
      evidenceSession = session
      evidenceLesson = lesson
      evidence = nil
    }
    evidenceLoading = true
    defer { if generation == evidenceGeneration { evidenceLoading = false } }
    do {
      let loaded = try await transport.evidence(course, lesson)
      try Task.checkCancellation()
      guard generation == evidenceGeneration else { return }
      evidence = .loaded(loaded)
    } catch is CancellationError {
      return
    } catch let failure as ConnectionFailure {
      guard generation == evidenceGeneration, !Task.isCancelled else { return }
      if case .missing = failure {
        evidence = .absent
      } else {
        evidence = .failed(Self.evidenceMessage(failure))
      }
    } catch {
      guard generation == evidenceGeneration, !Task.isCancelled else { return }
      evidence = .failed("This attempt's evidence could not be loaded. Retry to reconnect.")
    }
  }

  /// Echo the build the learner saw. On failure, read before offering another write;
  /// a lost response may mean that the server saved the change. Never apply it locally.
  func setAlreadyKnown(_ claimed: Bool, for shown: CourseLessonDetail, course: CourseID) async {
    let route = CourseLessonRoute(course: course, lesson: shown.id)
    guard !isMutating, !detailLoading, detailError == nil, detail(for: route) == shown,
          shown.progressAvailable, shown.claimAvailable, shown.action == .start,
          !shown.build.isEmpty, (shown.state == .claimed) != claimed else { return }
    let generation = detailGeneration
    changingClaim = true
    claimFailure = nil
    defer {
      changingClaim = false
      // The page reloads on return, including if it was opened while this write was in flight.
      claimRefreshVersions[course, default: 0] += 1
    }
    do {
      let updated = try await transport.claim(course, shown.id, shown.build, claimed)
      try Task.checkCancellation()
      guard detailGeneration == generation else { return }
      detail = updated
    } catch {
      guard detailGeneration == generation, !Task.isCancelled else { return }
      let message = Self.claimMessage(error)
      await loadLesson(course: course, lesson: shown.id)
      guard detailGeneration == generation + 1, !Task.isCancelled else { return }
      claimFailure = message
    }
  }

  /// The one Start/Carry On request. Repeating it is safe, so a second click while the request
  /// or the open after it is unfinished does nothing and never opens a second lesson.
  /// `open` returns false when the returned session could not be shown.
  public func start(
    _ lesson: String, course: CourseID,
    open: @MainActor (SessionID) async -> Bool
  ) async {
    guard !isMutating else { return }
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
            lesson: lesson, message: "The lesson could not be opened. Retry.", canRetry: true
          )
          return
        }
      }
    } catch is CancellationError {
      return
    } catch {
      startFailure = .init(lesson: lesson, message: Self.startMessage(error), canRetry: true)
    }
  }

  /// Reads one sealed attempt's immutable result. The response is cached by its own session,
  /// so opening an older attempt never replaces the latest one, and a response for a lesson no
  /// longer on screen is discarded.
  public func loadResult(course: CourseID, lesson: String, session: SessionID) async {
    useResultScope(course, lesson)
    let epoch = resultEpoch
    guard !loadingResultSessions.contains(session) else { return }
    loadingResultSessions.insert(session)
    resultErrors[session] = nil
    defer { if epoch == resultEpoch { loadingResultSessions.remove(session) } }
    do {
      let loaded = try await transport.result(course, lesson, session)
      try Task.checkCancellation()
      guard epoch == resultEpoch else { return }
      guard loaded.session == session else { throw ConnectionFailure.invalidResponse }
      attemptResults[session] = loaded
    } catch is CancellationError {
      return
    } catch {
      guard epoch == resultEpoch, !Task.isCancelled else { return }
      resultErrors[session] = Self.resultMessage(error)
    }
  }

  public func result(for session: SessionID?) -> CourseAttemptResult? {
    guard let session else { return nil }
    return attemptResults[session]
  }

  public func isLoadingResult(_ session: SessionID) -> Bool {
    loadingResultSessions.contains(session)
  }

  public func resultError(_ session: SessionID) -> String? {
    resultErrors[session]
  }

  /// The one explicit Finish request for a live attempt. `expectedRevision` is captured when
  /// the learner confirms, and Retry repeats that exact session and revision, never a newer
  /// one. A `stale-attempt` conflict reloads the lesson and requires a fresh confirmation.
  public func finish(
    _ lesson: String, course: CourseID, session: SessionID, expectedRevision: Int
  ) async {
    guard !isMutating else { return }
    guard expectedRevision > 0 else {
      finishFailure = .init(
        lesson: lesson, message: "This lesson's attempt has no saved revision to finish.",
        recovery: .reloadLesson
      )
      return
    }
    let intent = FinishIntent(
      course: course, lesson: lesson, session: session, revision: expectedRevision
    )
    finishIntent = intent
    await performFinish(intent)
  }

  /// Repeats the saved finish intent only when the failure says repeating could succeed.
  public func retryFinish() async {
    guard !isMutating,
          finishFailure?.recovery == .retry,
          let intent = finishIntent else { return }
    await performFinish(intent)
  }

  public func dismissFinishFailure() {
    finishFailure = nil
    finishIntent = nil
  }

  private func performFinish(_ intent: FinishIntent) async {
    guard finishingLesson == nil else { return }
    finishingLesson = intent.lesson
    finishFailure = nil
    defer { finishingLesson = nil }
    do {
      let result = try await transport.finish(
        intent.course, intent.lesson, intent.session, intent.revision
      )
      try Task.checkCancellation()
      guard finishIntent == intent else { return }
      useResultScope(intent.course, intent.lesson)
      attemptResults[result.session] = result
      finishIntent = nil
      // The response is authoritative even if this refresh fails; the cached result keeps the
      // page from offering Finish again while the detail catches up.
      await loadLesson(course: intent.course, lesson: intent.lesson)
    } catch is CancellationError {
      return
    } catch let conflict as CourseAttemptConflict {
      guard finishIntent == intent else { return }
      await failFinish(conflict, intent: intent)
    } catch {
      guard finishIntent == intent, !Task.isCancelled else { return }
      let outcome = Self.finishOutcome(error)
      finishFailure = .init(lesson: intent.lesson, message: outcome.0, recovery: outcome.1)
      if outcome.1 != .retry { finishIntent = nil }
    }
  }

  private func failFinish(_ conflict: CourseAttemptConflict, intent: FinishIntent) async {
    switch conflict.code {
    case .busy:
      finishFailure = .init(
        lesson: intent.lesson, message: conflict.message, recovery: .retry
      )
    case .staleAttempt, .finishedAttempt, .unknown:
      finishIntent = nil
      await loadLesson(course: intent.course, lesson: intent.lesson)
      finishFailure = .init(
        lesson: intent.lesson, message: conflict.message,
        recovery: detailError == nil ? .dismiss : .reloadLesson
      )
    }
  }

  /// Starts the one immediate successor of the exact sealed attempt shown at the top of the
  /// lesson. The predecessor is the idempotency key: after a lost response or a failed open,
  /// Retry either replays the same successor or opens the one already created.
  public func retake(
    _ lesson: String, course: CourseID, predecessor: SessionID,
    open: @MainActor (SessionID) async -> Bool
  ) async {
    guard !isMutating else { return }
    retakingLesson = lesson
    retakeFailure = nil
    defer { retakingLesson = nil }

    var intent = retakeIntent
    if intent?.course != course || intent?.lesson != lesson
      || intent?.predecessor != predecessor
    {
      intent = nil
    }

    if intent == nil {
      do {
        let successor = try await transport.retake(course, lesson, predecessor)
        try Task.checkCancellation()
        intent = RetakeIntent(
          course: course, lesson: lesson, predecessor: predecessor, successor: successor
        )
        retakeIntent = intent
      } catch is CancellationError {
        return
      } catch let conflict as CourseAttemptConflict {
        await failRetake(conflict, course: course, lesson: lesson)
        return
      } catch {
        let outcome = Self.retakeOutcome(error)
        retakeFailure = .init(lesson: lesson, message: outcome.0, recovery: outcome.1)
        if outcome.1 != .retry { retakeIntent = nil }
        return
      }
    }

    guard let intent else { return }
    let opened = await open(intent.successor)
    guard !Task.isCancelled else { return }
    if opened {
      retakeIntent = nil
      retakeFailure = nil
      await loadLesson(course: course, lesson: lesson)
    } else {
      retakeFailure = .init(
        lesson: lesson,
        message: "The new attempt started, but could not be opened. Retry to open it.",
        recovery: .retry
      )
    }
  }

  private func failRetake(
    _ conflict: CourseAttemptConflict, course: CourseID, lesson: String
  ) async {
    retakeIntent = nil
    switch conflict.code {
    case .busy:
      retakeFailure = .init(
        lesson: lesson, message: conflict.message, recovery: .retry
      )
    case .staleAttempt, .finishedAttempt, .unknown:
      await loadLesson(course: course, lesson: lesson)
      retakeFailure = .init(
        lesson: lesson, message: conflict.message,
        recovery: detailError == nil ? .dismiss : .reloadLesson
      )
    }
  }

  public func dismissRetakeFailure() {
    retakeFailure = nil
    retakeIntent = nil
  }

  private func useResultScope(_ course: CourseID, _ lesson: String) {
    let scope = CourseLessonRoute(course: course, lesson: lesson)
    guard resultScope != scope else { return }
    resultScope = scope
    resultEpoch += 1
    attemptResults.removeAll()
    loadingResultSessions.removeAll()
    resultErrors.removeAll()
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

  private static func claimMessage(_ error: any Error) -> String {
    switch error {
    case ConnectionFailure.invalid(let text), ConnectionFailure.conflict(let text),
         ConnectionFailure.unavailable(let text): text
    case ConnectionFailure.unauthorized: "Courses are not authorized. Relaunch the app."
    case ConnectionFailure.missing: "The course or lesson is unavailable."
    default: "Could not confirm the Already Known change."
    }
  }

  private static func evidenceMessage(_ error: any Error) -> String {
    switch error {
    case ConnectionFailure.invalid(let text), ConnectionFailure.conflict(let text),
         ConnectionFailure.unavailable(let text): text
    case ConnectionFailure.unauthorized: "Courses are not authorized. Relaunch the app."
    default: "This attempt's evidence could not be loaded. Retry to reconnect."
    }
  }

  private static func resultMessage(_ error: any Error) -> String {
    switch error {
    case ConnectionFailure.invalid(let text), ConnectionFailure.conflict(let text),
         ConnectionFailure.unavailable(let text): text
    case ConnectionFailure.unauthorized: "Courses are not authorized. Relaunch the app."
    case ConnectionFailure.missing: "This attempt's saved result is unavailable."
    default: CourseAttemptText.oldResultUnavailable
    }
  }

  private static func finishOutcome(
    _ error: any Error
  ) -> (String, CourseAttemptRecovery) {
    switch error {
    case ConnectionFailure.unavailable(let text): (text, .retry)
    case ConnectionFailure.invalid(let text), ConnectionFailure.conflict(let text):
      (text, .reloadLesson)
    case ConnectionFailure.unauthorized:
      ("Courses are not authorized. Relaunch the app.", .dismiss)
    case ConnectionFailure.missing:
      ("This lesson's attempt is unavailable. Reload the lesson to check its state.",
       .reloadLesson)
    default: ("The lesson could not be finished. Retry to reconnect.", .retry)
    }
  }

  private static func retakeOutcome(
    _ error: any Error
  ) -> (String, CourseAttemptRecovery) {
    switch error {
    case ConnectionFailure.unavailable(let text): (text, .retry)
    case ConnectionFailure.invalid(let text), ConnectionFailure.conflict(let text):
      (text, .reloadLesson)
    case ConnectionFailure.unauthorized:
      ("Courses are not authorized. Relaunch the app.", .dismiss)
    case ConnectionFailure.missing:
      ("This lesson's finished attempt is unavailable. Reload the lesson.",
       .reloadLesson)
    default: ("The lesson could not be started again. Retry to reconnect.", .retry)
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
