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

  /// Opens or reopens this lesson's one attempt. The request is safe to repeat, so the app
  /// keeps no start intent for it.
  public func attemptCourseLesson(
    course: CourseID, lesson: String
  ) async throws -> CourseLessonAttempt {
    guard course.isValid else { throw ConnectionFailure.invalid("Invalid course identifier.") }
    guard lesson.wholeMatch(of: /c[0-9]+-l[0-9]+/) != nil else {
      throw ConnectionFailure.invalid("Invalid course lesson identifier.")
    }
    switch try await client.attemptCourseLesson(
      .init(path: .init(course: course.value, lesson: lesson))
    ) {
    case .ok(let response): return .opened(SessionID(try response.body.json.id))
    case .unprocessableContent(let r): return .refused(try r.body.json.message)
    case .badRequest(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let r): throw ConnectionFailure.conflict(try r.body.json.message)
    case .internalServerError(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .serviceUnavailable(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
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
      status: try evidenceStatus(wire.status),
      passMark: wire.passMark,
      outcomes: try wire.outcomes.map(evidenceOutcome),
      unattributed: try wire.unattributed.map(excluded)
    )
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
      response: wire.response
    )
  }

  private static func excluded(
    _ wire: Components.Schemas.CourseEvidenceExcluded
  ) throws -> CourseEvidenceExcluded {
    .init(
      answerRef: wire.answerRef,
      questionId: wire.questionId,
      answeredAt: wire.answeredAt,
      reason: try exclusion(wire.reason)
    )
  }

  private static func evidenceStatus(
    _ wire: Components.Schemas.CourseEvidence.statusPayload
  ) throws -> CourseEvidenceStatus {
    try exactlyOne([
      (wire.value1 != nil, .observed),
      (wire.value2 != nil, .unscoredLegacy),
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
    .init(
      id: CourseID(wire.id),
      goal: wire.goal,
      builtAt: wire.builtAt,
      lessons: try wire.lessons.map(courseLessonSummary),
      milestones: wire.milestones.map {
        .init(id: $0.id, name: $0.name, sentences: $0.sentences, lessons: $0.lessons)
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
      )
    )
  }

  private static func courseLessonSummary(
    _ wire: Components.Schemas.CourseLessonSummary
  ) throws -> CourseLessonSummary {
    .init(
      id: wire.id, number: wire.number, title: wire.title, part: wire.part,
      milestone: wire.milestone, hasLab: wire.hasLab, failedCheck: wire.failedCheck,
      state: try state(wire.state.value1, wire.state.value2)
    )
  }

  private static func courseLesson(
    _ wire: Components.Schemas.CourseLessonDetail
  ) throws -> CourseLessonDetail {
    .init(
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
      state: try state(wire.state.value1, wire.state.value2)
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

  private static func state<T, U>(_ value1: T?, _ value2: U?) throws -> CourseLessonState {
    switch (value1, value2) {
    case (.some, nil): return .notStarted
    case (nil, .some): return .inProgress
    default: throw ConnectionFailure.invalidResponse
    }
  }
}
