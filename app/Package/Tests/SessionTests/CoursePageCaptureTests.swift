import AppKit
import Connection
import SwiftUI
import Testing
@testable import Session

/// Offscreen captures of the real course page and lesson page at the 480 pt content minimum in
/// both appearances. The running app is tiled by AeroSpace, so these are the narrow-layout
/// evidence; they are not a running-window acceptance check.
@Suite(.serialized)
@MainActor
struct CoursePageCaptureTests {
  nonisolated private static let page = CoursePage(
    id: CourseID("tides-5f3a9c21"),
    goal: "Understand how tides work",
    builtAt: "2026-11-17T09:30:00.000Z",
    lessons: [
      .init(id: "c1-l1", number: "1.1", title: "The Moon and the ocean", part: "part-1",
            milestone: "m1", hasLab: true, failedCheck: false, state: .notStarted),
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

  nonisolated private static let detail = CourseLessonDetail(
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
    failedCheck: nil, moved: nil, state: .notStarted
  )

  @Test(arguments: [false, true])
  func coursePageAtTheContentMinimum(dark: Bool) async throws {
    let model = model()
    try await capture(CoursePageView(model: model, courseID: Self.page.id) { _ in },
                      ready: { model.page != nil },
                      name: "course-page-480-\(dark ? "dark" : "light").png", dark: dark,
                      height: 1500)
  }

  @Test(arguments: [false, true])
  func lessonPageAtTheContentMinimum(dark: Bool) async throws {
    let model = model()
    try await capture(
      CourseLessonView(model: model, courseID: Self.page.id, lessonID: Self.detail.id,
                       openLesson: { _ in }, back: {}),
      ready: { model.detail != nil },
      name: "lesson-480-\(dark ? "dark" : "light").png", dark: dark, height: 1100
    )
  }

  private func model() -> CoursesModel {
    CoursesModel(transport: .init(
      list: { .init() },
      page: { _ in Self.page },
      lesson: { _, _ in Self.detail }
    ))
  }

  private func capture(_ view: some View, ready: @escaping () -> Bool, name: String,
                       dark: Bool, height: CGFloat) async throws {
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 480, height: height),
      styleMask: [.titled, .resizable], backing: .buffered, defer: false
    )
    window.isReleasedWhenClosed = false
    window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    let host = NSHostingView(rootView: view)
    window.contentView = host
    host.frame = NSRect(x: 0, y: 0, width: 480, height: height)
    host.layoutSubtreeIfNeeded()
    for _ in 0..<300 {
      host.layoutSubtreeIfNeeded()
      if ready() { break }
      try await Task.sleep(for: .milliseconds(10))
    }
    try await Task.sleep(for: .milliseconds(150))
    host.layoutSubtreeIfNeeded()
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    let png = try #require(bitmap.representation(using: .png, properties: [:]))
    let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../.scratch/tmp/ui-validation", isDirectory: true)
      .standardizedFileURL
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try png.write(to: directory.appendingPathComponent(name))
    #expect(host.bounds.width == 480)
    #expect(!window.isVisible && !window.isKeyWindow)
    window.close()
  }
}
