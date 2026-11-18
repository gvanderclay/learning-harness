import AppKit
import Connection
import SwiftUI
import Testing
@testable import Session

/// Offscreen captures of the real course page and lesson page at the 1036 pt default window
/// and the 480 pt content minimum, in both appearances. The running app is tiled by AeroSpace,
/// so these cover the sizes the window manager will not give it; they are not a running-window
/// acceptance check.
@Suite(.serialized)
@MainActor
struct CoursePageCaptureTests {
  /// The recommended lesson's available action decides the prominent button's label.
  nonisolated private static func page(lessonState: CourseLessonState = .notStarted) -> CoursePage {
    CoursePage(
      id: CourseID("tides-5f3a9c21"),
      goal: "Understand how tides work",
      builtAt: "2026-11-17T09:30:00.000Z",
      lessons: [
        .init(id: "c1-l1", number: "1.1", title: "The Moon and the ocean", part: "part-1",
              milestone: "m1", hasLab: true, failedCheck: false, state: lessonState),
        .init(id: "c1-l2", number: "1.2", title: "Spring and neap tides", part: "part-1",
              milestone: "m1", hasLab: true, failedCheck: false, state: .notStarted),
        .init(id: "c2-l2", number: "2.1", title: "Reading a tide table", part: "part-2",
              milestone: "m2", hasLab: true, failedCheck: true, state: .notStarted),
        .init(id: "c2-l1", number: "2.2", title: "The tidal day", part: "part-2",
              milestone: "m2", hasLab: false, failedCheck: false, state: .notStarted),
        .init(id: "c2-l3", number: "2.3", title: "Local effects: bays and estuaries",
              part: "part-2", milestone: "m2", hasLab: true, failedCheck: false,
              state: .notStarted),
        .init(id: "c3-l1", number: "3.1", title: "Measuring a tide gauge", part: "part-3",
              milestone: "m2", hasLab: true, failedCheck: false, state: .notStarted),
        .init(id: "c3-l2", number: "3.2", title: "Planning a field observation", part: "part-3",
              milestone: "m2", hasLab: true, failedCheck: false, state: .notStarted),
        .init(id: "c3-l3", number: "3.3", title: "Reporting your observations", part: "part-3",
              milestone: "m2", hasLab: false, failedCheck: false, state: .notStarted),
      ],
      milestones: [
        .init(id: "m1", name: "Explain the causes",
              sentences: ["Explain how the Moon's gravity raises two tidal bulges.",
                          "Distinguish spring and neap tides."],
              lessons: ["c1-l1", "c1-l2"]),
        .init(id: "m2", name: "Predict tides",
              sentences: ["Read a tide table and predict the next high water."],
              lessons: ["c2-l2", "c2-l1", "c2-l3", "c3-l1", "c3-l2", "c3-l3"]),
      ],
      parts: [.init(id: "part-1", name: "Foundations"), .init(id: "part-2", name: "Prediction"),
              .init(id: "part-3", name: "Field practice")],
      recommended: "c1-l1",
      report: .init(
        checks: [.init(check: "lab", lesson: "c2-l2", reason: "The lab shows one outcome.")],
        dollars: 3.75, dollarsPartial: true,
        failed: [.init(lesson: "c2-l2",
                       reason: "The lab shows only one of the two outcomes it names.")],
        gaps: ["The notes mention amphidromic points without explaining them."],
        leftOut: [.init(reason: "Not about Earth's tides.", units: ["u-moon", "u-solar"])],
        moved: [.init(lesson: "c2-l1", after: "c2-l2",
                      reason: "The tidal-day lesson needs the tide table first.")],
        notBuilt: [.init(chapter: 4, title: "Tides in the solar system",
                         reason: "The learner ended the build with what was finished.")],
        sources: 1
      )
    )
  }

  nonisolated private static let session = SessionID("learning_" + String(
    repeating: "a",
    count: 32
  ))

  nonisolated private static func detail(
    state: CourseLessonState = .notStarted
  ) -> CourseLessonDetail {
    CourseLessonDetail(
      id: "c1-l1", number: "1.1",
      title: .init(text: "The Moon and the ocean", origin: .builder),
      goal: .init(text: "Explain how the Moon raises two tidal bulges.", origin: .builder),
      milestone: .init(id: "m1", name: "Explain the causes", origin: .builder),
      part: .init(id: "part-1", name: "Foundations"),
      outcomes: [.init(text: "Describe the two tidal bulges.", origin: .builder),
                 .init(text: "Name the force that raises them.", origin: .builder)],
      goodPerformance: .init(sentence: "Explain how the Moon's gravity raises two tidal bulges.",
                             text: "You can point to both bulges and name gravity."),
      lab: .lab(.init(build: "Build a two-bulge model from a balloon and a lamp.",
                      measure: "Measure the bulge height at four points.",
                      shows: [1, 2], from: "The notes' own exercise.", origin: .source,
                      continues: .init(lesson: "c1-l2", number: "1.2",
                                       title: "Spring and neap tides"))),
      buildsOn: [], references: ["notes/foundations.md — lines 1–40"],
      failedCheck: nil, moved: nil, state: state,
      session: state == .inProgress ? session : nil,
      build: String(repeating: "c", count: 64), claimAvailable: state != .inProgress
    )
  }

  @Test(arguments: [1036.0, 480.0], [false, true])
  func coursePageOffersStartAtTheDefaultAndMinimumWidth(width: CGFloat, dark: Bool) async throws {
    let page = Self.page()
    let model = model(page: page)
    try await capture(CoursePageView(model: model, courseID: page.id) { _ in },
                      ready: { model.page != nil },
                      name: "course-page-start-\(Int(width))-\(dark ? "dark" : "light").png",
                      dark: dark, width: width, height: 1500)
  }

  @Test(arguments: [1036.0, 480.0], [false, true])
  func coursePageShowsTheLessonInProgress(width: CGFloat, dark: Bool) async throws {
    let page = Self.page(lessonState: .inProgress)
    let model = model(page: page)
    try await capture(CoursePageView(model: model, courseID: page.id) { _ in },
                      ready: { model.page != nil },
                      name: "course-page-in-progress-\(Int(width))-\(dark ? "dark" : "light").png",
                      dark: dark, width: width, height: 1500)
  }

  @Test(arguments: [1036.0, 480.0], [false, true])
  func lessonPageOffersCarryOnAtTheDefaultAndMinimumWidth(width: CGFloat, dark: Bool) async throws {
    let page = Self.page(lessonState: .inProgress)
    let detail = Self.detail(state: .inProgress)
    let model = model(page: page, detail: detail)
    try await capture(
      CourseLessonView(model: model, courseID: page.id, lessonID: detail.id,
                       openLesson: { _ in }, back: {}),
      ready: { model.detail != nil },
      name: "lesson-carry-on-\(Int(width))-\(dark ? "dark" : "light").png",
      dark: dark, width: width, height: 1100
    )
  }

  /// A failed request keeps the page in place with the backend's own message, and the button
  /// reads Retry because repeating it could succeed.
  @Test(arguments: [1036.0, 480.0], [false, true])
  func coursePageShowsAFailedRequest(width: CGFloat, dark: Bool) async throws {
    let page = Self.page()
    let model = CoursesModel(transport: .init(
      list: { .init() },
      page: { _ in page },
      lesson: { _, _ in Self.detail() },
      evidence: { _, _ in throw ConnectionFailure.missing },
      attempt: { _, _, _ in
        throw ConnectionFailure.conflict("This creation id already names a different session.")
      }
    ))
    await model.loadPage(page.id)
    try await capture(CoursePageView(model: model, courseID: page.id) { _ in },
                      ready: { model.page != nil },
                      name: "course-page-failed-\(Int(width))-\(dark ? "dark" : "light").png",
                      dark: dark, width: width, height: 1500,
                      action: { await model.start(
                        "c1-l1",
                        course: page.id,
                        courseVersion: page.courseVersion
                      ) { _ in true } },
                      settled: { model.startFailure != nil })
  }

  @Test(arguments: [1036.0, 480.0], [false, true])
  func milestoneProgressAndReviewStayReadable(width: CGFloat, dark: Bool) async throws {
    let page = Self.progressPage(carryingOn: dark)
    let model = model(page: page)
    try await capture(CoursePageView(model: model, courseID: page.id) { _ in },
                      ready: { model.page != nil },
                      name: "course-progress-\(Int(width))-\(dark ? "dark" : "light").png",
                      dark: dark, width: width, height: 1030)
  }

  @Test(arguments: [1036.0, 480.0], [false, true])
  func claimedLessonKeepsStartAndUndoVisible(width: CGFloat, dark: Bool) async throws {
    let page = Self.progressPage(carryingOn: false)
    let detail = Self.detail(state: .claimed)
    let model = model(page: page, detail: detail)
    try await capture(
      CourseLessonView(model: model, courseID: page.id, lessonID: detail.id,
                       openLesson: { _ in }, back: {}),
      ready: { model.detail?.state == .claimed },
      name: "lesson-already-known-\(Int(width))-\(dark ? "dark" : "light").png",
      dark: dark, width: width, height: 840
    )
  }

  @Test(arguments: [false, true])
  func commandArrowsNavigateCourseOrLesson(lesson: Bool) async throws {
    let page = Self.page()
    let detail = Self.detail()
    let model = model(page: page, detail: detail)
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 480, height: 320),
                          styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: lesson
      ? AnyView(CourseLessonView(model: model, courseID: page.id, lessonID: detail.id,
                                 openLesson: { _ in }, back: {}))
      : AnyView(CoursePageView(model: model, courseID: page.id, openLesson: { _ in })))
    window.contentView = host
    defer { window.contentView = nil; window.close() }

    func reader(_ view: NSView) -> NSScrollView? {
      if let scroll = view as? NSScrollView { return scroll }
      return view.subviews.lazy.compactMap(reader).first
    }
    func until(_ condition: () -> Bool) async throws {
      let deadline = ContinuousClock.now + .seconds(8)
      repeat {
        host.layoutSubtreeIfNeeded()
        if condition() { return }
        try await Task.sleep(for: .milliseconds(10))
      } while ContinuousClock.now < deadline
      try #require(condition())
    }
    try await until {
      let loaded = lesson ? model.detail?.id == detail.id : model.page?.id == page.id
      return loaded && (reader(host)?.documentView?.frame.height ?? 0) > 400
    }
    let scroll = try #require(reader(host))
    try #require(scroll.contentView.bounds.minY < 100)
    func arrow(up: Bool) throws -> NSEvent {
      let character = up ? "\u{f700}" : "\u{f701}"
      return try #require(NSEvent.keyEvent(with: .keyDown, location: .zero,
                                           modifierFlags: [.command, .numericPad, .function],
                                           timestamp: 0, windowNumber: window.windowNumber,
                                           context: nil,
                                           characters: character,
                                           charactersIgnoringModifiers: character,
                                           isARepeat: false, keyCode: up ? 126 : 125))
    }
    try #require(window.performKeyEquivalent(with: arrow(up: false)))
    try await until {
      guard let doc = scroll.documentView else { return false }
      return abs(doc.bounds.maxY - scroll.documentVisibleRect.maxY) < 2
    }
    try #require(window.performKeyEquivalent(with: arrow(up: true)))
    try await until {
      guard let doc = scroll.documentView else { return false }
      return abs(doc.bounds.minY - scroll.documentVisibleRect.minY) < 2
    }
    #expect(!window.isVisible && !window.isKeyWindow)
  }

  nonisolated private static func progressPage(carryingOn: Bool) -> CoursePage {
    let first = CourseLessonSummary(
      id: "c1-l1", number: "1.1", title: "The Moon and the ocean", part: "part-1",
      milestone: "m1", hasLab: true, failedCheck: false, state: .done
    )
    let next = CourseLessonSummary(
      id: "c1-l2", number: "1.2", title: "Spring and neap tides", part: "part-1",
      milestone: "m1", hasLab: true, failedCheck: false,
      state: carryingOn ? .inProgress : .done, standing: .done
    )
    let second: [CourseLessonSummary] = [
      .init(id: "c2-l1", number: "2.1", title: "Reading a tide table",
            part: "part-2", milestone: "m2", hasLab: true, failedCheck: false,
            state: .needsReview),
      .init(id: "c2-l2", number: "2.2", title: "Local effects: bays and estuaries",
            part: "part-2", milestone: "m2", hasLab: true, failedCheck: true,
            state: .finishedWithGaps),
      .init(id: "c2-l3", number: "2.3", title: "The tidal day",
            part: "part-2", milestone: "m2", hasLab: false, failedCheck: false,
            state: .claimed),
      .init(id: "c3-l1", number: "3.1", title: "Measuring a tide gauge",
            part: "part-3", milestone: "m2", hasLab: true, failedCheck: false,
            state: .notStarted),
    ]
    let base = page()
    return CoursePage(
      id: base.id, goal: base.goal, builtAt: base.builtAt, lessons: [first, next] + second,
      milestones: [
        .init(id: "m1", name: "Explain the causes",
              sentences: ["Explain how the Moon raises two tidal bulges."],
              lessons: [first.id, next.id],
              counts: .init(total: 2, done: 2, inProgress: carryingOn ? 1 : 0), reached: true),
        .init(id: "m2", name: "Predict tides",
              sentences: ["Read a tide table and predict the next high water."],
              lessons: second.map(\.id),
              counts: .init(total: 4, finishedWithGaps: 1, needsReview: 1, claimed: 1))
      ],
      parts: base.parts, recommended: carryingOn ? next.id : second.last?.id,
      report: .init(sources: 1), needsLook: ["c2-l1", "c2-l2"]
    )
  }

  private func model(
    page: CoursePage = CoursePageCaptureTests.page(),
    detail: CourseLessonDetail = CoursePageCaptureTests.detail()
  ) -> CoursesModel {
    CoursesModel(transport: .init(
      list: { .init() },
      page: { _ in page },
      lesson: { _, _ in detail },
      evidence: { _, _ in Self.evidence(for: detail) },
      attempt: { _, _, _ in .opened(SessionID("learning_" + String(repeating: "a", count: 32))) }
    ))
  }

  /// A saved attempt whose outcomes match the lesson, so the Carry On capture is a state the
  /// app can actually reach. The evidence's own states are captured in
  /// `CourseEvidenceCaptureTests`.
  nonisolated private static func evidence(
    for detail: CourseLessonDetail
  ) -> CourseEvidence {
    CourseEvidence(
      status: .observed, passMark: 0.9,
      outcomes: detail.outcomes.enumerated().map { index, outcome in
        .init(outcome: index + 1, text: outcome.text, status: .notShown,
              reason: .noEligibleEvidence, score: nil, window: [], excluded: [])
      },
      unattributed: [], session: detail.activeSession
    )
  }

  /// `action` runs once the page is ready, so a state the page produces itself (a failed
  /// request) is captured after the page's own load, not before it.
  private func capture(_ view: some View, ready: @escaping () -> Bool, name: String,
                       dark: Bool, width: CGFloat, height: CGFloat,
                       action: (@MainActor () async -> Void)? = nil,
                       settled: @escaping () -> Bool = { true }) async throws {
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: width, height: height),
      styleMask: [.titled, .resizable], backing: .buffered, defer: false
    )
    window.isReleasedWhenClosed = false
    window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    let host = NSHostingView(rootView: view)
    window.contentView = host
    host.frame = NSRect(x: 0, y: 0, width: width, height: height)
    host.layoutSubtreeIfNeeded()
    for _ in 0..<300 {
      host.layoutSubtreeIfNeeded()
      if ready() { break }
      try await Task.sleep(for: .milliseconds(10))
    }
    #expect(ready())
    if let action { await action() }
    for _ in 0..<300 {
      host.layoutSubtreeIfNeeded()
      if settled() { break }
      try await Task.sleep(for: .milliseconds(10))
    }
    try await Task.sleep(for: .milliseconds(150))
    host.layoutSubtreeIfNeeded()
    #expect(settled())
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    let png = try #require(bitmap.representation(using: .png, properties: [:]))
    let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../.scratch/tmp/ui-validation", isDirectory: true)
      .standardizedFileURL
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try png.write(to: directory.appendingPathComponent(name))
    #expect(host.bounds.width == width)
    #expect(!window.isVisible && !window.isKeyWindow)
    window.close()
  }
}
