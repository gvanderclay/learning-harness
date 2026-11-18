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
  public private(set) var removalPrompt: CourseRemovalPrompt?
  public private(set) var removalBusy = false
  public private(set) var removalNotice: String?
  public private(set) var removalResolution: CourseRemovalResolution?
  private var preparingRemoval: UUID?
  private var authorizedRemoval: CourseRemovalPrompt?
  private var removalTarget: CourseID?
  private var removalCheck: CourseRemovalCheck?

  private let transport: CoursesTransport
  private let dismissal: CourseReportDismissal
  private var listGeneration = 0
  private var pageGeneration = 0
  private var pageTarget: CourseID?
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
  public var isMutating: Bool {
    isAttemptMutating || removalBusy || preparingRemoval != nil || removalPrompt != nil
  }

  private var isAttemptMutating: Bool { isStarting || isFinishing || isRetaking || changingClaim }

  public var removalNeedsReload: Bool { removalCheck != nil && !removalBusy }

  public var removalActivity: String? {
    if preparingRemoval != nil { return "Checking saved course…" }
    if !removalBusy { return nil }
    return removalCheck == nil ? "Updating saved course…" : "Refreshing courses…"
  }

  public func courseStateUnconfirmed(_ course: CourseID) -> Bool {
    removalTarget == course
  }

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
    cancelCourseRemoval()
    pageTarget = id
    guard !courseStateUnconfirmed(id) else { return }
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
    guard !courseStateUnconfirmed(course) else { return }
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
    guard !courseStateUnconfirmed(course) else { return }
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
    guard !isMutating, !courseStateUnconfirmed(course),
          !detailLoading, detailError == nil, detail(for: route) == shown,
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
      let updated = try await transport.claim(
        course, shown.id, shown.build, claimed, shown.courseVersion
      )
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
    _ lesson: String, course: CourseID, courseVersion: String,
    open: @MainActor (SessionID) async -> Bool
  ) async {
    guard !isMutating, !courseStateUnconfirmed(course) else { return }
    startingLesson = lesson
    startFailure = nil
    defer { startingLesson = nil }
    do {
      let attempt = try await transport.attempt(course, lesson, courseVersion)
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
      let canRetry = if case ConnectionFailure.missing = error { false } else { true }
      startFailure = .init(lesson: lesson, message: Self.startMessage(error), canRetry: canRetry)
    }
  }

  /// Reads one sealed attempt's immutable result. The response is cached by its own session,
  /// so opening an older attempt never replaces the latest one, and a response for a lesson no
  /// longer on screen is discarded.
  public func loadResult(course: CourseID, lesson: String, session: SessionID) async {
    guard !courseStateUnconfirmed(course) else { return }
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
    guard !isMutating, !courseStateUnconfirmed(course) else { return }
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
          let intent = finishIntent, !courseStateUnconfirmed(intent.course) else { return }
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
    guard !isMutating, !courseStateUnconfirmed(course) else { return }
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

  public func observedVersion(of course: CourseID, lesson: String?) -> String? {
    if let lesson, detailScope == .init(course: course, lesson: lesson), let detail {
      return detail.courseVersion
    }
    return page?.id == course ? page?.courseVersion : nil
  }

  /// A notification is only authoritative for the root that sent it. Discard matching
  /// views without reselecting the slug. An unrelated window only refreshes its sidebar.
  public func receiveCourseRemoval(_ event: CourseRemovalBroadcast, storeID: String?,
                                   selectedCourse: CourseID?, selectedVersion: String?) -> Bool {
    guard event.belongs(to: storeID) else { return false }
    let didInvalidateSelection = event.invalidates(course: selectedCourse, version: selectedVersion)
    let didInvalidatePage = event.invalidates(course: page?.id, version: page?.courseVersion)
    let didInvalidateDetail = event.invalidates(course: detailScope?.course,
                                                version: detail?.courseVersion)
    if didInvalidateSelection || didInvalidatePage || didInvalidateDetail {
      let course = event.change.course
      if removalPrompt?.course == course || pageTarget == course { cancelCourseRemoval() }
      invalidateProgress(course)
      if didInvalidatePage { page = nil }
    }
    return didInvalidateSelection
  }

  /// The terminal watch event proves this attempt was removed, not that a same-slug
  /// course page is still the old course. Leave the stale route and reread the list.
  public func forgetRemovedCourseSession(in course: CourseID) {
    if pageTarget == course { cancelCourseRemoval() }
    invalidateProgress(course)
    if page?.id == course { page = nil }
    removalNotice = "This lesson attempt was removed. Choose the current course from the sidebar."
  }

  public func canPrepareRemoval(for course: CourseID) -> Bool {
    !isMutating && removalCheck == nil && !pageLoading && pageError == nil
      && pageTarget == course && page?.id == course && page?.courseVersion.isEmpty == false
  }

  /// Preflight is read-only. A page load, navigation or cancel invalidates the pending prompt.
  public func prepareCourseRemoval(_ action: CourseRemovalAction, for course: CourseID) async {
    guard canPrepareRemoval(for: course), let page, !Task.isCancelled else { return }
    let generation = pageGeneration
    let request = UUID()
    let version = page.courseVersion
    preparingRemoval = request
    removalNotice = nil
    defer { if preparingRemoval == request { preparingRemoval = nil } }
    do {
      let proof = try await transport.prepareRemoval(course, action, version)
      guard !Task.isCancelled, preparingRemoval == request, pageGeneration == generation,
            self.page?.courseVersion == version else { return }
      guard !proof.isEmpty else { throw ConnectionFailure.invalidResponse }
      removalPrompt = .init(course: course, action: action, goal: page.goal, id: request,
                            courseVersion: version, proof: proof)
    } catch {
      guard !Task.isCancelled, preparingRemoval == request, pageGeneration == generation
      else { return }
      if let refusal = error as? CourseRemovalRefusal,
         refusal == .staleCourse || refusal == .missing {
        preparingRemoval = nil
        removalBusy = true
        defer { removalBusy = false }
        removalTarget = course
        invalidateProgress(course)
        await beginCourseRemovalCheck(.init(
          course: course, courseVersion: version, goal: page.goal, id: request,
          outcome: .refused(refusal)
        ))
      } else {
        removalNotice = (error as? CourseRemovalRefusal)?.guidance
          ?? "Couldn’t check this course. Nothing was submitted."
      }
    }
  }

  public func cancelCourseRemoval() {
    preparingRemoval = nil
    removalPrompt = nil
  }

  /// Consume the displayed intent synchronously in its destructive button, before the
  /// presentation dismisses. It cannot be authorized again, even by the same button's closure.
  @discardableResult
  public func authorizeCourseRemoval(_ shown: CourseRemovalPrompt) -> Bool {
    guard removalPrompt == shown, !isAttemptMutating, !removalBusy, removalCheck == nil,
          !pageLoading, pageError == nil, pageTarget == shown.course,
          page?.id == shown.course, page?.courseVersion == shown.courseVersion else {
      return false
    }
    removalPrompt = nil
    authorizedRemoval = shown
    removalBusy = true
    return true
  }

  public func applyCourseRemoval() async {
    guard let submitted = authorizedRemoval else { return }
    authorizedRemoval = nil
    defer { removalBusy = false }
    guard !Task.isCancelled else { return }
    removalTarget = submitted.course
    invalidateProgress(submitted.course)

    let outcome: CourseRemovalCheck.Outcome
    do {
      let receipt = try await transport.remove(submitted.course, submitted.action, submitted.proof)
      switch (submitted.action, receipt) {
      case (.reset, .reset(let version))
        where !version.isEmpty && version != submitted.courseVersion:
        outcome = .returned(receipt)
      case (.delete, .deleted):
        outcome = .returned(receipt)
      default:
        outcome = .uncertain
      }
    } catch let refusal as CourseRemovalRefusal {
      outcome = .refused(refusal)
    } catch {
      // Losing or cancelling the reply says nothing about whether the write committed.
      outcome = .uncertain
    }

    await beginCourseRemovalCheck(.init(
      course: submitted.course, courseVersion: submitted.courseVersion,
      goal: submitted.goal, id: submitted.id, outcome: outcome
    ))
  }

  private func beginCourseRemovalCheck(_ check: CourseRemovalCheck) async {
    removalCheck = check
    await readAfterCourseRemoval(check)
  }

  /// Recovery never resends a destructive command, including after a lost response.
  public func reloadAfterCourseRemoval() async {
    guard let removalCheck, !removalBusy else { return }
    removalBusy = true
    defer { removalBusy = false }
    await readAfterCourseRemoval(removalCheck)
  }

  public func dismissCourseRemovalNotice() {
    guard removalCheck == nil, !removalBusy else { return }
    removalNotice = nil
  }

  /// Drop only this course's cached session/view identities and defeat any older suspended read.
  /// Keep page structure in place while the corresponding authoritative read is outstanding.
  private func invalidateProgress(_ course: CourseID) {
    listGeneration += 1
    listLoading = false
    if pageTarget == course {
      pageGeneration += 1
      pageLoading = false
      pageError = nil
      startFailure = nil
    }
    if detailScope?.course == course {
      detailGeneration += 1
      detailScope = nil
      detailLoading = false
      detail = nil
      detailError = nil
      claimFailure = nil
    }
    if evidenceScope?.course == course {
      evidenceGeneration += 1
      evidenceScope = nil
      evidenceSession = nil
      evidenceLesson = nil
      evidenceLoading = false
      evidence = nil
    }
    if resultScope?.course == course {
      resultEpoch += 1
      resultScope = nil
      attemptResults.removeAll()
      resultErrors.removeAll()
      loadingResultSessions.removeAll()
    }
    if finishIntent?.course == course {
      finishIntent = nil
      finishFailure = nil
    }
    if retakeIntent?.course == course {
      retakeIntent = nil
      retakeFailure = nil
    }
  }

  private func readAfterCourseRemoval(_ check: CourseRemovalCheck) async {
    let course = check.course
    let receipt: CourseRemovalReceipt? = if case .returned(let receipt) = check.outcome {
      receipt
    } else { nil }

    if receipt == .deleted, removalResolution?.id != check.id {
      // Confirmed deletion unselects before the new list, even if the slug is reused.
      if let page, page.id == course, page.courseVersion == check.courseVersion,
         dismissal.isDismissed(page) {
        dismissal.show(page)
      }
      leaveRemovedCourse(check, receipt: receipt)
      removeCourseRow(course)
    } else if case .reset = receipt, removalResolution?.id != check.id {
      // This receipt alone proves old identities were retired. Other windows need
      // not wait for this window's refresh; the origin still hides stale progress.
      removalResolution = .init(course: course, previousVersion: check.courseVersion,
                                receipt: receipt, leaveCourse: false, id: check.id)
    }

    removalNotice = recoveryMessage(check, loaded: false)
    guard !Task.isCancelled else { return }
    await load()
    guard !Task.isCancelled else { return }

    if receipt != .deleted {
      do {
        let loaded = try await transport.page(course)
        guard !Task.isCancelled else { return }
        let expected = if case .reset(let version) = receipt {
          version
        } else { check.courseVersion }

        if loaded.courseVersion != expected {
          leaveRemovedCourse(check, receipt: receipt)
        } else if loaded.progressAvailable && loaded.claimsAvailable || receipt == nil {
          if pageTarget == course {
            page = loaded
            reportHidden = dismissal.isDismissed(loaded)
          }
          removalResolution = .init(course: course, previousVersion: check.courseVersion,
                                    receipt: receipt, leaveCourse: false, id: check.id)
        } else {
          // A retained build with unreadable progress does not prove a clean reset view.
          return
        }
      } catch ConnectionFailure.missing {
        guard !Task.isCancelled else { return }
        leaveRemovedCourse(check, receipt: receipt)
        removeCourseRow(course)
      } catch { return }
    }

    guard listError == nil else { return }
    removalCheck = nil
    removalTarget = nil
    removalNotice = recoveryMessage(check, loaded: true)
  }

  private func leaveRemovedCourse(_ check: CourseRemovalCheck, receipt: CourseRemovalReceipt?) {
    if page?.id == check.course { page = nil }
    removalResolution = .init(course: check.course, previousVersion: check.courseVersion,
                              receipt: receipt, leaveCourse: true, id: check.id)
  }

  private func removeCourseRow(_ course: CourseID) {
    if let list {
      self.list = .init(courses: list.courses.filter { $0.id != course },
                        unavailable: list.unavailable)
    }
  }

  private func recoveryMessage(_ check: CourseRemovalCheck, loaded: Bool) -> String? {
    switch check.outcome {
    case .returned(.deleted):
      loaded
        ? "“\(check.goal)” was deleted. Its archived sources were kept."
        : "The course was deleted, but the course list hasn’t refreshed. Reload Courses."
    case .returned(.reset):
      loaded
        ? (removalResolution?.leaveCourse == true
          ? "The reset was confirmed, but that course is no longer available. Choose a course from the sidebar."
          : nil)
        : "The reset was confirmed, but the current course state hasn’t loaded. Reload Courses."
    case .refused(let refusal):
      loaded ? refusal.guidance : "\(refusal.guidance) Reload Courses to check the saved state."
    case .uncertain:
      loaded
        ? (removalResolution?.leaveCourse == true
          ? "The reply was lost and the original course is no longer available. No request was repeated."
          : "The reply was lost. Showing what’s saved now; no request was repeated.")
        : "Couldn’t confirm the action. Reload Courses to check what’s saved. If it still won’t load, relaunch the app. Nothing will be resent."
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
