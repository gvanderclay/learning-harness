import API
import Foundation

extension BackendConnection {
  public func courseList() async throws -> CourseList {
    switch try await client.listCourses(.init()) {
    case .ok(let response):
      let wire = try response.body.json
      return .init(courses: wire.courses.map(Self.courseSummary), unavailable: wire.unavailable)
    case .badRequest(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let r): throw ConnectionFailure.conflict(try r.body.json.message)
    case .unprocessableContent(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .internalServerError(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .serviceUnavailable(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  public func coursePage(_ course: CourseID) async throws -> CoursePage {
    guard course.isValid else { throw ConnectionFailure.invalid("Invalid course identifier.") }
    switch try await client.openCourse(.init(path: .init(course: course.value))) {
    case .ok(let response):
      let wire = try response.body.json
      guard wire.id == course.value else { throw ConnectionFailure.invalidResponse }
      return try Self.coursePage(wire)
    case .badRequest(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let r): throw ConnectionFailure.conflict(try r.body.json.message)
    case .unprocessableContent(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .internalServerError(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .serviceUnavailable(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  public func courseLesson(course: CourseID, lesson: String) async throws -> CourseLessonDetail {
    guard course.isValid else { throw ConnectionFailure.invalid("Invalid course identifier.") }
    guard lesson.wholeMatch(of: /c[0-9]+-l[0-9]+/) != nil else {
      throw ConnectionFailure.invalid("Invalid course lesson identifier.")
    }
    switch try await client.openCourseLesson(
      .init(path: .init(course: course.value, lesson: lesson))
    ) {
    case .ok(let response):
      let wire = try response.body.json
      guard wire.id == lesson else { throw ConnectionFailure.invalidResponse }
      return try Self.courseLesson(wire)
    case .badRequest(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let r): throw ConnectionFailure.conflict(try r.body.json.message)
    case .unprocessableContent(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .internalServerError(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .serviceUnavailable(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  /// Mark or undo a learner claim against the publication they actually saw. Only the
  /// returned server detail can establish a claim; a conflict requires a fresh read.
  public func setCourseLessonClaim(
    course: CourseID, lesson: String, build: String, claimed: Bool, courseVersion: String
  ) async throws -> CourseLessonDetail {
    guard course.isValid, Self.validCourseVersion(courseVersion) else {
      throw ConnectionFailure.invalid("Reload the course before changing this lesson.")
    }
    guard lesson.wholeMatch(of: /c[0-9]+-l[0-9]+/) != nil else {
      throw ConnectionFailure.invalid("Invalid course lesson identifier.")
    }
    switch try await client.setCourseLessonClaim(.init(
      path: .init(course: course.value, lesson: lesson),
      body: .json(.init(build: build, claimed: claimed, courseVersion: courseVersion))
    )) {
    case .ok(let response):
      let wire = try response.body.json
      guard wire.id == lesson, wire.courseVersion == courseVersion else {
        throw ConnectionFailure.invalidResponse
      }
      return try Self.courseLesson(wire)
    case .badRequest(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let r): throw ConnectionFailure.conflict(try r.body.json.message)
    case .unprocessableContent(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .internalServerError(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .serviceUnavailable(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  /// Opens or reopens this lesson's one attempt. The request is safe to repeat, so the app
  /// keeps no start intent for it.
  public func attemptCourseLesson(
    course: CourseID, lesson: String, courseVersion: String
  ) async throws -> CourseLessonAttempt {
    guard course.isValid, Self.validCourseVersion(courseVersion) else {
      throw ConnectionFailure.invalid("Reload the course before starting this lesson.")
    }
    guard lesson.wholeMatch(of: /c[0-9]+-l[0-9]+/) != nil else {
      throw ConnectionFailure.invalid("Invalid course lesson identifier.")
    }
    switch try await client.attemptCourseLesson(.init(
      path: .init(course: course.value, lesson: lesson),
      body: .json(.init(courseVersion: courseVersion))
    )) {
    case .ok(let response): return .opened(SessionID(try response.body.json.id))
    case .unprocessableContent(let r): return .refused(try r.body.json.message)
    case .badRequest(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let r):
      let problem = try r.body.json
      if problem.code.value6 == .stale_hyphen_course { return .refused(problem.message) }
      throw ConnectionFailure.conflict(problem.message)
    case .internalServerError(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .serviceUnavailable(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  /// Seals the live attempt at the exact revision the learner confirmed. Repeating the same
  /// session and revision replays the prior result; a changed revision is refused as a typed
  /// conflict, so this app never finishes on evidence the learner did not see.
  public func finishCourseLesson(
    course: CourseID, lesson: String, session: SessionID, expectedRevision: Int
  ) async throws -> CourseAttemptResult {
    guard course.isValid else { throw ConnectionFailure.invalid("Invalid course identifier.") }
    guard lesson.wholeMatch(of: /c[0-9]+-l[0-9]+/) != nil else {
      throw ConnectionFailure.invalid("Invalid course lesson identifier.")
    }
    guard session.isValid else { throw ConnectionFailure.invalid("Invalid attempt identifier.") }
    guard expectedRevision > 0 else {
      throw ConnectionFailure.invalid("Invalid attempt revision.")
    }
    switch try await client.finishCourseLesson(.init(
      path: .init(course: course.value, lesson: lesson),
      body: .json(.init(expectedRevision: expectedRevision, session: session.value))
    )) {
    case .ok(let response):
      return try Self.courseAttemptResult(response.body.json, session: session)
    case .conflict(let r): throw Self.attemptConflict(try r.body.json)
    case .badRequest(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .unprocessableContent(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .internalServerError(let r):
      throw ConnectionFailure.unavailable(try r.body.json.message)
    case .serviceUnavailable(let r):
      throw ConnectionFailure.unavailable(try r.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  /// Starts the one immediate successor of a sealed attempt. The sealed predecessor is the
  /// whole key, so repeating the request after a lost response replays the same successor.
  public func retakeCourseLesson(
    course: CourseID, lesson: String, session: SessionID
  ) async throws -> SessionID {
    guard course.isValid else { throw ConnectionFailure.invalid("Invalid course identifier.") }
    guard lesson.wholeMatch(of: /c[0-9]+-l[0-9]+/) != nil else {
      throw ConnectionFailure.invalid("Invalid course lesson identifier.")
    }
    guard session.isValid else { throw ConnectionFailure.invalid("Invalid attempt identifier.") }
    switch try await client.retakeCourseLesson(.init(
      path: .init(course: course.value, lesson: lesson),
      body: .json(.init(session: session.value))
    )) {
    case .ok(let response):
      let next = SessionID(try response.body.json.id)
      guard next.isValid else { throw ConnectionFailure.invalidResponse }
      return next
    case .conflict(let r): throw Self.attemptConflict(try r.body.json)
    case .badRequest(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .unprocessableContent(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .internalServerError(let r):
      throw ConnectionFailure.unavailable(try r.body.json.message)
    case .serviceUnavailable(let r):
      throw ConnectionFailure.unavailable(try r.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  /// Reads one sealed attempt's immutable result, including an older attempt after a retake.
  /// A result that does not exist or is not sealed is `missing`.
  public func courseAttemptResult(
    course: CourseID, lesson: String, session: SessionID
  ) async throws -> CourseAttemptResult {
    guard course.isValid else { throw ConnectionFailure.invalid("Invalid course identifier.") }
    guard lesson.wholeMatch(of: /c[0-9]+-l[0-9]+/) != nil else {
      throw ConnectionFailure.invalid("Invalid course lesson identifier.")
    }
    guard session.isValid else { throw ConnectionFailure.invalid("Invalid attempt identifier.") }
    switch try await client.readCourseAttemptResult(.init(
      path: .init(course: course.value, lesson: lesson, session: session.value)
    )) {
    case .ok(let response):
      return try Self.courseAttemptResult(response.body.json, session: session)
    case .conflict(let r): throw Self.attemptConflict(try r.body.json)
    case .badRequest(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .unprocessableContent(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .internalServerError(let r):
      throw ConnectionFailure.unavailable(try r.body.json.message)
    case .serviceUnavailable(let r):
      throw ConnectionFailure.unavailable(try r.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  /// Reads one lesson attempt's current formative evidence. An absent attempt is `missing`
  /// (404); the read never opens a turn, repairs a record, writes a score or needs the current
  /// course build. A rebuilt course has its own attempt, so two builds are never merged.
  public func courseEvidence(
    course: CourseID, lesson: String
  ) async throws -> CourseEvidence {
    guard course.isValid else { throw ConnectionFailure.invalid("Invalid course identifier.") }
    guard lesson.wholeMatch(of: /c[0-9]+-l[0-9]+/) != nil else {
      throw ConnectionFailure.invalid("Invalid course lesson identifier.")
    }
    switch try await client.readCourseOutcomeEvidence(
      .init(path: .init(course: course.value, lesson: lesson))
    ) {
    case .ok(let response):
      return try Self.courseEvidence(response.body.json)
    case .badRequest(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let r): throw ConnectionFailure.conflict(try r.body.json.message)
    case .unprocessableContent(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .internalServerError(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .serviceUnavailable(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  private static func courseEvidence(
    _ wire: Components.Schemas.CourseEvidence
  ) throws -> CourseEvidence {
    .init(
      status: try evidenceStatus(wire.status.value1, wire.status.value2),
      passMark: wire.passMark,
      outcomes: try wire.outcomes.map(evidenceOutcome),
      unattributed: try wire.unattributed.map(excluded),
      session: SessionID(wire.session),
      revision: wire.revision
    )
  }

  private static func courseAttemptResult(
    _ wire: Components.Schemas.CourseAttemptResult, session: SessionID
  ) throws -> CourseAttemptResult {
    guard wire.kind == .result, wire.session == session.value else {
      throw ConnectionFailure.invalidResponse
    }
    return .init(
      session: SessionID(wire.session),
      attempt: wire.attempt,
      finishedAt: wire.finishedAt,
      state: try attemptState(wire.state.value1, wire.state.value2),
      passMark: wire.passMark,
      outcomes: try wire.outcomes.map(evidenceOutcome),
      unattributed: try wire.unattributed.map(excluded),
      status: try evidenceStatus(wire.status.value1, wire.status.value2),
      tutorSummary: wire.tutorSummary.map(resultNote),
      taught: wire.taught.map(resultNote),
      misunderstandings: wire.misunderstandings.map(resultNote)
    )
  }

  private static func resultNote(
    _ wire: Components.Schemas.CourseResultNote
  ) -> CourseResultNote {
    .init(text: wire.text, entryRef: wire.entryRef)
  }

  private static func resultNote(
    _ wire: Components.Schemas.CourseResultNoteOrNull
  ) -> CourseResultNote {
    .init(text: wire.text, entryRef: wire.entryRef)
  }

  /// The generated union carries exactly one non-nil conflict code. Only the codes this app
  /// acts on are named; every other code is still shown with the backend's own message.
  private static func attemptConflict(
    _ wire: Components.Schemas.Problem
  ) -> CourseAttemptConflict {
    let code: CourseAttemptConflictCode
    if wire.code.value3 == .busy {
      code = .busy
    } else if wire.code.value4 == .stale_hyphen_attempt {
      code = .staleAttempt
    } else if wire.code.value13 == .finished_hyphen_attempt {
      code = .finishedAttempt
    } else {
      code = .unknown
    }
    return .init(code: code, message: wire.message)
  }

  private static func evidenceOutcome(
    _ wire: Components.Schemas.CourseEvidenceOutcome
  ) throws -> CourseEvidenceOutcome {
    .init(
      outcome: wire.outcome,
      text: wire.text,
      status: try outcomeStatus(wire.status),
      reason: try outcomeReason(wire.reason),
      score: wire.score,
      window: try wire.window.map(evidenceAnswer),
      excluded: try wire.excluded.map(excluded)
    )
  }

  private static func evidenceAnswer(
    _ wire: Components.Schemas.CourseEvidenceAnswer
  ) throws -> CourseEvidenceAnswer {
    .init(
      answerRef: wire.answerRef,
      questionId: wire.questionId,
      answeredAt: wire.answeredAt,
      correct: wire.correct,
      format: try evidenceFormat(wire.format),
      phase: try evidencePhase(wire.phase),
      question: wire.question,
      questionDetails: wire.questionDetails,
      response: wire.response,
      session: wire.session.map(SessionID.init)
    )
  }

  private static func excluded(
    _ wire: Components.Schemas.CourseEvidenceExcluded
  ) throws -> CourseEvidenceExcluded {
    .init(
      answerRef: wire.answerRef,
      questionId: wire.questionId,
      answeredAt: wire.answeredAt,
      reason: try exclusion(wire.reason),
      session: wire.session.map(SessionID.init)
    )
  }

  private static func evidenceStatus<T, U>(
    _ value1: T?, _ value2: U?
  ) throws -> CourseEvidenceStatus {
    try exactlyOne([
      (value1 != nil, .observed),
      (value2 != nil, .unscoredLegacy),
    ])
  }

  private static func attemptState<T, U>(
    _ value1: T?, _ value2: U?
  ) throws -> CourseAttemptState {
    try exactlyOne([
      (value1 != nil, .done),
      (value2 != nil, .finishedWithGaps),
    ])
  }

  private static func outcomeStatus(
    _ wire: Components.Schemas.CourseEvidenceOutcome.statusPayload
  ) throws -> CourseOutcomeStatus {
    try exactlyOne([
      (wire.value1 != nil, .shown),
      (wire.value2 != nil, .notShown),
      (wire.value3 != nil, .unresolved),
    ])
  }

  private static func outcomeReason(
    _ wire: Components.Schemas.CourseEvidenceOutcome.reasonPayload
  ) throws -> CourseOutcomeReason {
    try exactlyOne([
      (wire.value1 != nil, .shown),
      (wire.value2 != nil, .noEligibleEvidence),
      (wire.value3 != nil, .belowPassMark),
      (wire.value4 != nil, .needsOwnWords),
      (wire.value5 != nil, .ownWordsWindowPolicy),
      (wire.value6 != nil, .unresolvedEvidence),
    ])
  }

  private static func evidenceFormat(
    _ wire: Components.Schemas.CourseEvidenceAnswer.formatPayload
  ) throws -> CourseEvidenceFormat {
    try exactlyOne([
      (wire.value1 != nil, .choice),
      (wire.value2 != nil, .ownWords),
    ])
  }

  private static func evidencePhase(
    _ wire: Components.Schemas.CourseEvidenceAnswer.phasePayload
  ) throws -> CourseEvidencePhase {
    try exactlyOne([
      (wire.value1 != nil, .probe),
      (wire.value2 != nil, .teach),
    ])
  }

  private static func exclusion(
    _ wire: Components.Schemas.CourseEvidenceExcluded.reasonPayload
  ) throws -> CourseEvidenceExclusion {
    try exactlyOne([
      (wire.value1 != nil, .skipped),
      (wire.value2 != nil, .dontKnowPolicy),
      (wire.value3 != nil, .unsupportedResponse),
      (wire.value4 != nil, .prediction),
      (wire.value5 != nil, .notAnOutcomeCheck),
      (wire.value6 != nil, .unboundDiagnostic),
      (wire.value7 != nil, .supersededBrief),
      (wire.value8 != nil, .unsourcedDiagnostic),
      (wire.value9 != nil, .judgmentMissing),
      (wire.value10 != nil, .belowStandard),
      (wire.value11 != nil, .hinted),
      (wire.value12 != nil, .eligibilityUncertain),
      (wire.value13 != nil, .partialCreditPolicy),
      (wire.value14 != nil, .gradeUncertain),
    ])
  }

  /// A generated union carries exactly one non-nil case; anything else is a malformed response.
  private static func exactlyOne<T>(_ candidates: [(Bool, T)]) throws -> T {
    let present = candidates.filter { $0.0 }
    guard present.count == 1, let found = present.first else {
      throw ConnectionFailure.invalidResponse
    }
    return found.1
  }

  private static func courseSummary(
    _ wire: Components.Schemas.CourseSummary
  ) -> CourseSummary {
    .init(id: CourseID(wire.id), goal: wire.goal, lessons: wire.lessons,
          inProgress: wire.inProgress)
  }

  private static func coursePage(_ wire: Components.Schemas.CoursePage) throws -> CoursePage {
    guard validCourseVersion(wire.courseVersion) else { throw ConnectionFailure.invalidResponse }
    return .init(
      id: CourseID(wire.id),
      goal: wire.goal,
      builtAt: wire.builtAt,
      lessons: try wire.lessons.map(courseLessonSummary),
      milestones: wire.milestones.map {
        .init(
          id: $0.id, name: $0.name, sentences: $0.sentences, lessons: $0.lessons,
          counts: .init(
            total: $0.counts.total, done: $0.counts.done,
            finishedWithGaps: $0.counts.finishedWithGaps, needsReview: $0.counts.needsReview,
            claimed: $0.counts.claimed, inProgress: $0.counts.inProgress
          ),
          reached: $0.reached
        )
      },
      parts: wire.parts.map { .init(id: $0.id, name: $0.name) },
      recommended: wire.recommended,
      report: CourseReport(
        checks: wire.report.checks.map {
          .init(check: $0.check, lesson: $0.lesson, reason: $0.reason)
        },
        dollars: wire.report.dollars,
        dollarsPartial: wire.report.dollarsPartial,
        failed: wire.report.failed.map { .init(lesson: $0.lesson, reason: $0.reason) },
        gaps: wire.report.gaps,
        leftOut: wire.report.leftOut.map { .init(reason: $0.reason, units: $0.units) },
        moved: wire.report.moved.map {
          .init(lesson: $0.lesson, after: $0.after, reason: $0.reason)
        },
        notBuilt: wire.report.notBuilt.map {
          .init(chapter: $0.chapter, title: $0.title, reason: $0.reason)
        },
        sources: wire.report.sources
      ),
      needsLook: wire.needsLook,
      progressAvailable: wire.progressAvailable,
      claimsAvailable: wire.claimsAvailable,
      courseVersion: wire.courseVersion
    )
  }

  private static func courseLessonSummary(
    _ wire: Components.Schemas.CourseLessonSummary
  ) throws -> CourseLessonSummary {
    .init(
      id: wire.id, number: wire.number, title: wire.title, part: wire.part,
      milestone: wire.milestone, hasLab: wire.hasLab, failedCheck: wire.failedCheck,
      state: try state(wire.state.value1, wire.state.value2, wire.state.value3,
                       wire.state.value4, wire.state.value5, wire.state.value6),
      session: wire.session.map(SessionID.init),
      action: try action(wire.action.value1, wire.action.value2, wire.action.value3),
      standing: try standing(wire.standing?.rawValue)
    )
  }

  private static func courseLesson(
    _ wire: Components.Schemas.CourseLessonDetail
  ) throws -> CourseLessonDetail {
    guard validCourseVersion(wire.courseVersion) else { throw ConnectionFailure.invalidResponse }
    return .init(
      id: wire.id,
      number: wire.number,
      title: try attributed(wire.title),
      goal: try attributed(wire.goal),
      milestone: .init(
        id: wire.milestone.id, name: wire.milestone.name,
        origin: try origin(wire.milestone.origin.value1, wire.milestone.origin.value2)
      ),
      part: .init(id: wire.part.id, name: wire.part.name),
      outcomes: try wire.outcomes.map(attributed),
      goodPerformance: wire.goodPerformance.map {
        .init(sentence: $0.sentence, text: $0.text)
      },
      lab: try lab(wire.lab),
      buildsOn: wire.buildsOn.map {
        .init(lesson: $0.lesson, number: $0.number, title: $0.title)
      },
      references: wire.references,
      failedCheck: wire.failedCheck,
      moved: wire.moved.map { .init(after: $0.after, reason: $0.reason) },
      state: try state(wire.state.value1, wire.state.value2, wire.state.value3,
                       wire.state.value4, wire.state.value5, wire.state.value6),
      session: wire.session.map(SessionID.init),
      revision: wire.revision,
      results: try (wire.results ?? []).map(courseAttemptSummary),
      action: try action(wire.action.value1, wire.action.value2, wire.action.value3),
      standing: try standing(wire.standing?.rawValue),
      build: wire.build,
      claimAvailable: wire.claimAvailable,
      progressAvailable: wire.progressAvailable,
      courseVersion: wire.courseVersion
    )
  }

  private static func courseAttemptSummary(
    _ wire: Components.Schemas.CourseAttemptSummary
  ) throws -> CourseAttemptSummary {
    .init(
      session: SessionID(wire.session), attempt: wire.attempt, finishedAt: wire.finishedAt,
      state: try attemptState(wire.state.value1, wire.state.value2)
    )
  }

  private static func attributed(
    _ wire: Components.Schemas.CourseAttributed
  ) throws -> CourseAttributed {
    .init(text: wire.text,
          origin: try origin(wire.origin.value1, wire.origin.value2))
  }

  private static func lab(_ wire: Components.Schemas.CourseLessonLab) throws -> CourseLab {
    switch (wire.value1, wire.value2) {
    case (.some(let lab), nil):
      return .lab(.init(
        build: lab.build,
        measure: lab.measure,
        shows: lab.shows,
        from: lab.from,
        origin: try origin(lab.origin.value1, lab.origin.value2),
        continues: lab.continues.map {
          .init(lesson: $0.lesson, number: $0.number, title: $0.title)
        }
      ))
    case (nil, .some(let none)):
      return .none(reason: none.reason)
    default:
      throw ConnectionFailure.invalidResponse
    }
  }

  /// The generated unions carry one non-nil case; anything else is a malformed response.
  private static func origin<T, U>(_ value1: T?, _ value2: U?) throws -> CourseOrigin {
    switch (value1, value2) {
    case (.some, nil): return .source
    case (nil, .some): return .builder
    default: throw ConnectionFailure.invalidResponse
    }
  }

  private static func state<T, U, V, W, X, Y>(
    _ value1: T?, _ value2: U?, _ value3: V?, _ value4: W?, _ value5: X?, _ value6: Y?
  ) throws -> CourseLessonState {
    try exactlyOne([
      (value1 != nil, .notStarted),
      (value2 != nil, .inProgress),
      (value3 != nil, .done),
      (value4 != nil, .finishedWithGaps),
      (value5 != nil, .claimed),
      (value6 != nil, .needsReview),
    ])
  }

  private static func action<T, U, V>(
    _ value1: T?, _ value2: U?, _ value3: V?
  ) throws -> CourseLessonAction {
    try exactlyOne([
      (value1 != nil, .start),
      (value2 != nil, .carryOn),
      (value3 != nil, .takeAgain),
    ])
  }

  private static func standing(_ rawValue: String?) throws -> CourseLessonStanding? {
    guard let rawValue else { return nil }
    guard let standing = CourseLessonStanding(rawValue: rawValue) else {
      throw ConnectionFailure.invalidResponse
    }
    return standing
  }
}
