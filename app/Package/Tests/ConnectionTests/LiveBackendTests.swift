import Connection
import Foundation
import Testing

struct LiveBackendTests {
  @Test(
    .enabled(if: ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"),
    .timeLimit(.minutes(1)), arguments: [false, true]
  )
  func generatedClientDrivesRealFauxProbe(recall: Bool) async throws {
    let env = ProcessInfo.processInfo.environment
    let address = try #require(env["LH_BASE_URL"])
    let url = try #require(URL(string: address))
    let token = try #require(env["LH_TOKEN"])
    let backend = BackendConnection(address: .init(url: url, bearer: token))
    try await backend.awaitReadiness()
    let createID = UUID()
    let id = try await backend.createLearning(recall: recall, createID: createID)
    let repeated = try await backend.createLearning(recall: recall, createID: createID)
    #expect(id == repeated)
    #expect(id == (try SessionID.forLearningCreation(createID: createID)))
    let initial = try await backend.open(id)
    #expect(initial.continuation == nil)
    let command = CommandID(UUID())
    _ = try await backend.submit(id, id: command, action: .message("Understand cache misses."))
    _ = try await backend.submit(id, id: command, action: .message("Understand cache misses."))
    let pending = try await settled(backend, id)
    let card = try #require(
      pending.history.compactMap { item -> QuestionPresentation? in
        if case .question(_, let content, nil, nil, _) = item { return content }
        return nil
      }.first
    )
    #expect(
      pending.history.filter {
        if case .text(_, .learner, "Understand cache misses.", _) = $0 { return true }
        return false
      }.count == 1
    )
    try await backend.abort(id)
    let afterAbort = try await backend.open(id)
    #expect(afterAbort.history == pending.history)
    _ = try await backend.submit(
      id, id: CommandID(UUID()),
      action: .answer(
        card.id,
        .submit(
          values: recall ? [] : ["many"], dontKnow: false,
          text: recall ? "Each miss independently queries the database." : nil,
          other: nil, confidence: recall ? nil : 70, thinking: "No coordination",
          thinkingWhileReading: nil
        )
      )
    )
    let answered = try await settled(backend, id)
    let saved = try #require(answered.history.first { $0.id == card.id.value })
    switch saved {
    case .question(
      _,
      _,
      .probe(let values, false, 70, true, _, _)?,
      .probe(_, let explanation)?,
      _
    ):
      #expect(values == ["many"])
      #expect(explanation.contains("PRIVATE EXPLANATION"))
    case .question(_, _, .recall(let text, _, _)?, .recall(let commitment)?, _):
      #expect(text.contains("independently"))
      #expect(commitment.contains("PRIVATE COMMITMENT"))
    default: Issue.record("Expected the backend's saved answer and reveal.")
    }
    let ask = try #require(
      answered.history.compactMap { item -> QuestionPresentation? in
        if case .question(_, let content, nil, nil, _) = item { return content }
        return nil
      }.first
    )
    _ = try await backend.submit(id, id: CommandID(UUID()), action: .answer(ask.id, .skip))
    let ready = try await settled(backend, id)
    #expect(ready.phase == .plan)
    #expect(ready.continuation == nil)
    let assessment = try #require(ready.history.compactMap { item -> Assessment? in
      if case .handoff(_, let assessment) = item { return assessment }
      return nil
    }.first)
    #expect(assessment
      .forLearner ==
      "- You can follow independent cache reads.\n- You'll start by tracing shared requests, where your explanation got shaky.")
    #expect(assessment.strands == [.init(
      name: "Cache misses", assessment: "Floor: independent reads. Ceiling: coordination."
    )])
    #expect(assessment.summary == "Start with fan-out, then coordinate misses.")
    let reopened = try await backend.open(id)
    #expect(reopened.history == ready.history)
    let unauthorized = BackendConnection(address: .init(url: url, bearer: "wrong"))
    await #expect(throws: ConnectionFailure.self) { _ = try await unauthorized.open(id) }
  }

  /// A real faux-server course journey over the production generated client: mark, skip,
  /// reject a stale build, undo, start anyway, finish, then deliberately retake. Dated
  /// results stay immutable. Scratch folder only.
  @Test(
    .enabled(if: ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"),
    .timeLimit(.minutes(2))
  )
  func courseProgressMarksUndoesFinishesAndKeepsDatedResults() async throws {
    let env = ProcessInfo.processInfo.environment
    let address = try #require(env["LH_BASE_URL"])
    let url = try #require(URL(string: address))
    let token = try #require(env["LH_TOKEN"])
    let backend = BackendConnection(address: .init(url: url, bearer: token))
    try await backend.awaitReadiness()

    let list = try await backend.courseList()
    let course = CourseID("tides-5f3a9c21")
    try #require(list.courses.contains { $0.id == course })
    let page = try await backend.coursePage(course)
    #expect(page.progressAvailable && page.claimsAvailable)
    let lesson = try #require(page.recommended)
    #expect(lesson == page.milestones.first?.lessons.first)
    let before = try await backend.courseLesson(course: course, lesson: lesson)
    #expect(before.state == .notStarted && before.claimAvailable)

    let marked = try await backend.setCourseLessonClaim(
      course: course, lesson: lesson, build: before.build, claimed: true,
      courseVersion: before.courseVersion
    )
    #expect(marked.state == .claimed && marked.action == .start)
    #expect(marked.standing == nil && marked.results.isEmpty && marked.session == nil)
    let markedPage = try await backend.coursePage(course)
    #expect(markedPage.lesson(lesson)?.state == .claimed)
    #expect(markedPage.recommended == page.milestones.first?.lessons.dropFirst().first)
    #expect(markedPage.milestones.first?.counts.claimed == 1)
    #expect(markedPage.milestones.first?.counts.done == 0)
    #expect(markedPage.milestones.first?.reached == false)

    let staleBuild = String(repeating: before.build.first == "f" ? "a" : "f", count: 64)
    do {
      _ = try await backend.setCourseLessonClaim(
        course: course, lesson: lesson, build: staleBuild, claimed: false,
        courseVersion: before.courseVersion
      )
      Issue.record("The server accepted a claim mutation for the wrong build")
    } catch ConnectionFailure.conflict {
      let reloaded = try await backend.courseLesson(course: course, lesson: lesson)
      #expect(reloaded.state == .claimed && reloaded.build == before.build)
    }

    let undone = try await backend.setCourseLessonClaim(
      course: course, lesson: lesson, build: marked.build, claimed: false,
      courseVersion: marked.courseVersion
    )
    #expect(undone.state == .notStarted)
    let undonePage = try await backend.coursePage(course)
    #expect(undonePage.recommended == lesson)
    #expect(undonePage.milestones.first?.counts.claimed == 0)

    _ = try await backend.setCourseLessonClaim(
      course: course, lesson: lesson, build: undone.build, claimed: true,
      courseVersion: undone.courseVersion
    )
    let attempt = try await backend.attemptCourseLesson(
      course: course,
      lesson: lesson,
      courseVersion: undone.courseVersion
    )
    let session: SessionID
    switch attempt {
    case .opened(let id): session = id
    case .refused(let message):
      Issue.record("The faux lesson was refused: \(message)")
      return
    }
    _ = try await settled(backend, session)

    let live = try await backend.courseLesson(course: course, lesson: lesson)
    #expect(live.state == .inProgress && live.action == .carryOn)
    #expect(live.activeSession == session && !live.claimAvailable)
    let livePage = try await backend.coursePage(course)
    #expect(livePage.recommended == lesson)
    #expect(livePage.milestones.first?.counts.claimed == 0)
    #expect(livePage.milestones.first?.counts.inProgress == 1)
    let revision = try #require(live.revision)
    #expect(revision > 0, "Any saved mutation gives the live attempt a revision to confirm")

    let result = try await backend.finishCourseLesson(
      course: course, lesson: lesson, session: session, expectedRevision: revision
    )
    #expect(result.session == session)
    #expect(result.state == .finishedWithGaps,
            "The scripted opening leaves no answered outcome, so this is a gaps result")
    #expect(result.outcomes.map(\.text) == live.outcomes.map(\.text))
    #expect(result.gaps.count > 0)
    #expect(result.finishedDate.timeIntervalSince1970 > 0)

    #expect(try await backend.finishCourseLesson(
      course: course, lesson: lesson, session: session, expectedRevision: revision
    ) == result, "The exact session and revision replay the same saved result")
    #expect(try await backend.courseAttemptResult(
      course: course, lesson: lesson, session: session
    ) == result)

    let sealed = try await backend.courseLesson(course: course, lesson: lesson)
    #expect(sealed.state == .finishedWithGaps && sealed.standing == .finishedWithGaps)
    #expect(sealed.action == .takeAgain && sealed.currentResultSession == session)
    #expect(sealed.revision == nil)
    #expect(sealed.results.first?.session == session)
    #expect(sealed.results.first?.state == result.state)
    #expect(sealed.results.first?.finishedAt == result.finishedAt)
    let reviewed = try await backend.coursePage(course)
    #expect(reviewed.needsLook == [lesson])
    #expect(reviewed.recommended != lesson)
    #expect(reviewed.milestones.first?.counts.finishedWithGaps == 1)

    let successor = try await backend.retakeCourseLesson(
      course: course, lesson: lesson, session: session
    )
    #expect(successor != session)
    #expect(try await backend.retakeCourseLesson(
      course: course, lesson: lesson, session: session
    ) == successor, "The sealed predecessor replays its one successor")
    let retaken = try await backend.courseLesson(course: course, lesson: lesson)
    #expect(retaken.state == .inProgress && retaken.action == .carryOn)
    #expect(retaken.standing == .finishedWithGaps)
    #expect(retaken.activeSession == successor && retaken.currentResultSession == nil)
    #expect(retaken.results.contains { $0.session == session })
    let retakenPage = try await backend.coursePage(course)
    #expect(retakenPage.recommended == lesson && retakenPage.needsLook == [lesson])
    #expect(retakenPage.milestones.first?.counts.finishedWithGaps == 1)
    #expect(retakenPage.milestones.first?.counts.inProgress == 1)
    #expect(try await backend.courseAttemptResult(
      course: course, lesson: lesson, session: session
    ) == result, "The old immutable result stays readable after the retake")
  }

  private func settled(_ backend: BackendConnection, _ id: SessionID) async throws
    -> SessionSnapshot
  {
    let feed = try await backend.watch(id)
    for try await event in feed {
      if case .ended = event { return try await backend.open(id) }
    }
    throw ConnectionFailure.invalidResponse
  }
}
