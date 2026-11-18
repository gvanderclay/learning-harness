import AppKit
import Connection
import Foundation
import SwiftUI
import Testing
@testable import Session

@MainActor
struct CourseRemovalModelTests {
  @Test(arguments: CourseRemovalAction.allCases)
  func cancellingEitherPromptDoesNotSubmit(action: CourseRemovalAction) async throws {
    let fixture = RemovalFixture()
    let model = fixture.model
    await model.loadPage(RemovalFixture.course)
    await model.prepareCourseRemoval(action, for: RemovalFixture.course)
    let shown = try #require(model.removalPrompt)
    #expect(shown.action == action)
    #expect(shown.title.contains("Coastal observations"))
    #expect(shown.message.contains("permanently deleted"))
    switch action {
    case .reset: #expect(shown.message
        .contains("The course, its level and archived sources will stay"))
    case .delete: #expect(shown.message.contains("The course itself"))
    }
    #expect(await fixture.server.submissions.isEmpty, "Opening is preflight only")
    model.cancelCourseRemoval()
    #expect(model.removalPrompt == nil)
    #expect(!model.authorizeCourseRemoval(shown), "A dismissed prompt can't be consumed")
    await model.applyCourseRemoval()
    #expect(await fixture.server.submissions.isEmpty)
    #expect(model.page?.lessons.first?.session == RemovalFixture.session)
  }

  @Test func navigatingDuringPreflightDiscardsItsLatePrompt() async {
    let fixture = RemovalFixture()
    let model = fixture.model
    let gate = RemovalGate<String>()
    await fixture.server.pausePreparation(at: gate)
    await model.loadPage(RemovalFixture.course)
    let preparing = Task {
      await model.prepareCourseRemoval(.reset, for: RemovalFixture.course)
    }
    await gate.waitForRequest()
    await model.loadPage(RemovalFixture.sibling)
    await gate.resolve("late-proof")
    await preparing.value
    #expect(model.removalPrompt == nil)
    #expect(model.page?.id == RemovalFixture.sibling)
    #expect(await fixture.server.submissions.isEmpty)
  }

  @Test func staleRefusalReloadsProgressWithoutRetryOrConfirmingAgain() async throws {
    let fixture = RemovalFixture()
    let model = fixture.model
    let shown = try await fixture.prepare(.delete)
    await fixture.server.refuse(.staleConfirmation)
    #expect(model.authorizeCourseRemoval(shown))
    #expect(!model.authorizeCourseRemoval(shown))
    await model.applyCourseRemoval()

    #expect(await fixture.server.submissions == [.delete])
    #expect(model.page?.id == RemovalFixture.course)
    #expect(model.page?.lessons.first?.session == RemovalFixture.session)
    #expect(model.removalPrompt == nil)
    #expect(model.removalNotice?.contains("progress changed") == true)
    await model.reloadAfterCourseRemoval()
    #expect(await fixture.server.submissions == [.delete])
  }

  @Test func busyPreflightExplainsWhyAndNeverOpensConfirmation() async {
    let fixture = RemovalFixture()
    let model = fixture.model
    await model.loadPage(RemovalFixture.course)
    await fixture.server.refusePreparation(.busy)
    await model.prepareCourseRemoval(.reset, for: RemovalFixture.course)
    #expect(model.removalPrompt == nil)
    #expect(model.removalNotice?.contains("Wait") == true)
    #expect(model.page?.lessons.first?.session == RemovalFixture.session)
    #expect(await fixture.server.submissions.isEmpty)
  }

  @Test func busySubmissionCannotOverlapASecondSubmission() async throws {
    let fixture = RemovalFixture()
    let model = fixture.model
    let shown = try await fixture.prepare(.delete)
    let gate = RemovalGate<CourseRemovalReceipt>()
    await fixture.server.pauseMutation(at: gate)
    #expect(model.authorizeCourseRemoval(shown))
    let applying = Task { await model.applyCourseRemoval() }
    await gate.waitForRequest()
    #expect(model.removalBusy)
    #expect(model.courseStateUnconfirmed(RemovalFixture.course))
    #expect(!model.canPrepareRemoval(for: RemovalFixture.course))
    await model.prepareCourseRemoval(.reset, for: RemovalFixture.course)
    await model.applyCourseRemoval()
    await gate.fail(CourseRemovalRefusal.busy)
    await applying.value
    #expect(await fixture.server.submissions == [.delete])
    #expect(model.removalNotice?.contains("busy") == true)
    #expect(!model.removalBusy)
    #expect(!model.courseStateUnconfirmed(RemovalFixture.course))
  }

  @Test func resetInvalidatesDetailEvidenceAndResultsAndReloadsRecommendation() async throws {
    let fixture = RemovalFixture()
    let model = fixture.model
    let shown = try await fixture.prepare(.reset)
    let course = RemovalFixture.course
    let lesson = RemovalFixture.lesson
    let session = RemovalFixture.session
    await model.loadLesson(course: course, lesson: lesson)
    await model.loadEvidence(course: course, lesson: lesson, session: session)
    await model.loadResult(course: course, lesson: lesson, session: session)
    try #require(model.detail?.session == session)
    try #require(model.result(for: session) != nil)
    let inFlight = RemovalGate<CourseAttemptResult>()
    await fixture.server.pauseResult(at: inFlight)
    let old = Task { await model.loadResult(course: course, lesson: lesson, session: session) }
    await inFlight.waitForRequest()

    #expect(model.authorizeCourseRemoval(shown))
    await model.applyCourseRemoval()
    await inFlight.resolve(RemovalFixture.result)
    await old.value
    #expect(model.removalResolution?.leaveCourse == false)
    #expect(model.page?.id == course)
    #expect(model.page?.courseVersion == RemovalFixture.resetVersion)
    #expect(model.page?.recommended == lesson)
    #expect(model.page?.needsLook == [])
    #expect(model.list?.courses.first { $0.id == course }?.inProgress == 0)
    #expect(model.detail == nil && model.evidence == nil)
    #expect(model.result(for: session) == nil)
    await model.loadLesson(course: course, lesson: lesson)
    #expect(model.detail?.state == .notStarted)
    #expect(model.detail?.session == nil)
  }

  @Test func lostReplyIsCheckedViaReadsEvenIfFirstReloadFails() async throws {
    let fixture = RemovalFixture()
    let model = fixture.model
    let shown = try await fixture.prepare(.reset)
    await fixture.server.loseReplyAndFailRead()
    #expect(model.authorizeCourseRemoval(shown))
    await model.applyCourseRemoval()

    #expect(model.removalNeedsReload)
    #expect(model.courseStateUnconfirmed(RemovalFixture.course))
    #expect(model.removalNotice?.contains("Nothing will be resent") == true)
    await model.prepareCourseRemoval(.reset, for: RemovalFixture.course)
    #expect(model.removalPrompt == nil)
    await model.reloadAfterCourseRemoval()
    #expect(await fixture.server.submissions == [.reset])
    #expect(model.removalResolution?.receipt == nil)
    #expect(model.removalResolution?.leaveCourse == true,
            "A changed version without a receipt cannot be adopted automatically")
    #expect(model.page == nil)
    #expect(!model.removalNeedsReload)
  }

  @Test func removalBroadcastIsScopedToRootAndPublicationAndLeavesUnrelatedSession() async throws {
    let fixture = RemovalFixture()
    let model = fixture.model
    let shown = try await fixture.prepare(.reset)
    try #require(model.authorizeCourseRemoval(shown))
    await model.applyCourseRemoval()
    let change = try #require(model.removalResolution)
    let event = CourseRemovalBroadcast(storeID: "original-root", change: change)

    let anotherRoot = RemovalFixture().model
    let siblingWindow = RemovalFixture().model
    await anotherRoot.loadPage(change.course)
    await siblingWindow.loadPage(change.course)
    #expect(!anotherRoot.receiveCourseRemoval(
      event, storeID: "other-root", selectedCourse: change.course,
      selectedVersion: change.previousVersion
    ))
    #expect(anotherRoot.page?.courseVersion == change.previousVersion)
    #expect(!model.receiveCourseRemoval(
      event, storeID: "original-root", selectedCourse: change.course,
      selectedVersion: RemovalFixture.resetVersion
    ))
    #expect(model.page?.courseVersion == RemovalFixture.resetVersion)
    var selection = WindowSelection()
    selection.choose(.session(RemovalFixture.session))
    #expect(!siblingWindow.receiveCourseRemoval(
      event, storeID: "original-root", selectedCourse: selection.course, selectedVersion: nil
    ))
    #expect(siblingWindow.page == nil, "Related background data is invalidated, not the session")
    selection.applyCourseRemoval(change)
    #expect(selection.sidebar == .session(RemovalFixture.session))
  }

  @Test(arguments: [480, 1036], [false, true])
  func checkOnlyRecoveryIsVisibleInTheOffscreenCourseSurface(width: Int, dark: Bool) async throws {
    let fixture = RemovalFixture()
    let model = fixture.model
    let shown = try await fixture.prepare(.reset)
    await fixture.server.loseReplyAndFailRead()
    try #require(model.authorizeCourseRemoval(shown))
    await model.applyCourseRemoval()
    try #require(model.removalNeedsReload)
    let appearance = try #require(NSAppearance(named: dark ? .darkAqua : .aqua))
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: width, height: 420),
      styleMask: [.titled, .resizable], backing: .buffered, defer: false
    )
    window.isReleasedWhenClosed = false
    window.appearance = appearance
    let host = NSHostingView(rootView: VStack(spacing: 0) {
      CourseRemovalStatusView(message: model.removalNotice, activity: model.removalActivity,
                              reload: {}, dismiss: {})
      CoursePageView(model: model, courseID: RemovalFixture.course, openLesson: { _ in })
    }
    .frame(width: CGFloat(width), height: 420)
    .background(Color(nsColor: .textBackgroundColor)))
    host.appearance = appearance
    window.contentView = host
    defer {
      window.contentView = nil
      window.close()
    }
    host.frame = NSRect(x: 0, y: 0, width: width, height: 420)
    await withCheckedContinuation { continuation in
      DispatchQueue.main.async { continuation.resume() }
    }
    host.layoutSubtreeIfNeeded()
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    appearance.performAsCurrentDrawingAppearance {
      host.cacheDisplay(in: host.bounds, to: bitmap)
    }
    #expect(host.bounds.size == NSSize(width: width, height: 420))
    let png = try #require(bitmap.representation(using: .png, properties: [:]))
    let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../.scratch/tmp/ui-validation", isDirectory: true)
      .standardizedFileURL
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let name = "course-removal-reload-\(width)-\(dark ? "dark" : "light").png"
    try png.write(to: directory.appendingPathComponent(name))
    #expect(!window.isVisible && !window.isKeyWindow)
  }

  @Test func deleteLeavesSelectionEvenIfAReplacementReusesTheSlug() async throws {
    let fixture = RemovalFixture()
    let model = fixture.model
    let shown = try await fixture.prepare(.delete)
    await fixture.server.replaceAfterDelete()
    #expect(model.authorizeCourseRemoval(shown))
    await model.applyCourseRemoval()

    let change = try #require(model.removalResolution)
    var selection = WindowSelection()
    selection.choose(.course(change.course))
    selection.openLesson(RemovalFixture.lesson)
    selection.openCourseLesson(RemovalFixture.session)
    selection.applyCourseRemoval(change)
    #expect(selection.sidebar == nil && selection.courseLesson == nil && selection.lesson == nil)
    #expect(model.page == nil)
    #expect(model.list?.courses.first { $0.id == change.course }?.goal == "Replacement")
    selection.choose(.session(RemovalFixture.session))
    selection.applyCourseRemoval(change)
    #expect(selection.sidebar == .session(RemovalFixture.session))
  }
}

@MainActor
private final class RemovalFixture {
  nonisolated static let course = CourseID("coast-01234567")
  nonisolated static let sibling = CourseID("other-12345678")
  nonisolated static let lesson = "c1-l1"
  nonisolated static let session = SessionID("learning_" + String(repeating: "d", count: 32))
  nonisolated static let version = String(repeating: "a", count: 64)
  nonisolated static let resetVersion = String(repeating: "b", count: 64)
  nonisolated static let result = CourseAttemptResult(
    session: session, attempt: 1, finishedAt: 1, state: .finishedWithGaps,
    passMark: 0.9, outcomes: [], unattributed: [], status: .observed, tutorSummary: nil
  )
  let server = RemovalServer()
  let model: CoursesModel

  init() {
    let server = self.server
    var transport = CoursesTransport(
      list: { await server.list() },
      page: { try await server.page($0) },
      lesson: { try await server.detail($0, $1) },
      evidence: { _, _ in
        CourseEvidence(status: .observed, passMark: 0.9, outcomes: [], unattributed: [],
                       session: Self.session)
      },
      attempt: { _, _, _ in throw ConnectionFailure.invalidResponse },
      result: { _, _, _ in try await server.result() }
    )
    transport.prepareRemoval = { try await server.prepare($0, $1, $2) }
    transport.remove = { try await server.remove($0, $1, $2) }
    model = CoursesModel(transport: transport)
  }

  func prepare(_ action: CourseRemovalAction) async throws -> CourseRemovalPrompt {
    await model.load()
    await model.loadPage(Self.course)
    await model.prepareCourseRemoval(action, for: Self.course)
    return try #require(model.removalPrompt)
  }
}

private actor RemovalServer {
  private(set) var submissions: [CourseRemovalAction] = []
  private var reset = false
  private var deleted = false
  private var replace = false
  private var failNextPage = false
  private var loseReply = false
  private var refusal: CourseRemovalRefusal?
  private var preparationRefusal: CourseRemovalRefusal?
  private var preflightGate: RemovalGate<String>?
  private var mutationGate: RemovalGate<CourseRemovalReceipt>?
  private var resultGate: RemovalGate<CourseAttemptResult>?

  func pausePreparation(at gate: RemovalGate<String>) { preflightGate = gate }
  func pauseMutation(at gate: RemovalGate<CourseRemovalReceipt>) { mutationGate = gate }
  func pauseResult(at gate: RemovalGate<CourseAttemptResult>) { resultGate = gate }
  func refuse(_ refusal: CourseRemovalRefusal) { self.refusal = refusal }
  func refusePreparation(_ refusal: CourseRemovalRefusal) { preparationRefusal = refusal }
  func loseReplyAndFailRead() { loseReply = true }
  func replaceAfterDelete() { replace = true }

  func prepare(_ id: CourseID, _ action: CourseRemovalAction, _ version: String) async throws
    -> String
  {
    guard id == RemovalFixture.course, version == RemovalFixture.version else {
      throw CourseRemovalRefusal.staleCourse
    }
    if let preparationRefusal { throw preparationRefusal }
    if let preflightGate { return try await preflightGate.request() }
    return "proof-\(action.rawValue)"
  }

  func remove(_ id: CourseID, _ action: CourseRemovalAction, _ proof: String) async throws
    -> CourseRemovalReceipt
  {
    submissions.append(action)
    guard id == RemovalFixture.course, proof == "proof-\(action.rawValue)" else {
      throw CourseRemovalRefusal.invalid
    }
    if let refusal { throw refusal }
    if let mutationGate { return try await mutationGate.request() }
    switch action {
    case .reset:
      reset = true
      if loseReply {
        failNextPage = true
        throw URLError(.networkConnectionLost)
      }
      return .reset(courseVersion: RemovalFixture.resetVersion)
    case .delete:
      deleted = true
      return .deleted
    }
  }

  func list() -> CourseList {
    let sibling = CourseSummary(id: RemovalFixture.sibling, goal: "Sibling", lessons: 1,
                                inProgress: 0)
    guard !deleted || replace else { return .init(courses: [sibling]) }
    return .init(courses: [sibling, .init(
      id: RemovalFixture.course, goal: deleted ? "Replacement" : "Coastal observations",
      lessons: 1, inProgress: reset || deleted ? 0 : 1
    )])
  }

  func page(_ id: CourseID) throws -> CoursePage {
    let summary = try #require(list().courses.first { $0.id == id })
    if failNextPage, id == RemovalFixture.course {
      failNextPage = false
      throw URLError(.networkConnectionLost)
    }
    let active = summary.inProgress == 1
    return .init(id: id, goal: summary.goal, builtAt: "2026-11-01T00:00:00Z", lessons: [
      .init(id: RemovalFixture.lesson, number: "1.1", title: "A coastal observation",
            part: "p", milestone: "m", hasLab: false, failedCheck: false,
            state: active ? .inProgress : .notStarted,
            session: active ? RemovalFixture.session : nil),
    ], milestones: [], parts: [], recommended: active ? nil : RemovalFixture.lesson,
    report: .init(), needsLook: active ? [RemovalFixture.lesson] : [],
    courseVersion: reset || deleted ? RemovalFixture.resetVersion : RemovalFixture.version)
  }

  func detail(_ course: CourseID, _ lesson: String) throws -> CourseLessonDetail {
    let summary = try #require(try page(course).lesson(lesson))
    let title = CourseAttributed(text: summary.title, origin: .builder)
    return .init(id: lesson, number: summary.number, title: title, goal: title,
                 milestone: .init(id: "m", name: "Understand", origin: .builder),
                 part: .init(id: "p", name: "Observe"), outcomes: [], goodPerformance: nil,
                 lab: .none(reason: "No lab"), buildsOn: [], references: [], failedCheck: nil,
                 moved: nil, state: summary.state, session: summary.session)
  }

  func result() async throws -> CourseAttemptResult {
    if let resultGate { return try await resultGate.request() }
    return RemovalFixture.result
  }
}

/// An actor-controlled suspension, not a sleep standing in for a request having started.
private actor RemovalGate<Value: Sendable> {
  private var pending: CheckedContinuation<Value, any Error>?
  private var started: CheckedContinuation<Void, Never>?

  func request() async throws -> Value {
    try await withCheckedThrowingContinuation {
      pending = $0
      started?.resume()
      started = nil
    }
  }

  func waitForRequest() async {
    if pending != nil { return }
    await withCheckedContinuation { started = $0 }
  }

  func resolve(_ value: Value) {
    pending?.resume(returning: value)
    pending = nil
  }

  func fail(_ error: any Error) {
    pending?.resume(throwing: error)
    pending = nil
  }
}
