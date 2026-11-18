import AppKit
import Connection
import SwiftUI
import Testing
@testable import Session

/// Real production layout in a never-shown window. Count work, not elapsed time: scrolling
/// back across a milestone must not recreate that entire milestone in one layout update.
@Suite(.serialized)
@MainActor
struct CoursePageScrollTests {
  nonisolated private static func page(allNeedReview: Bool) -> CoursePage {
    let lessons: [CourseLessonSummary] = (1...205).map { index in
      .init(id: "lesson-\(index)", number: "\((index - 1) / 20 + 1).\((index - 1) % 20 + 1)",
            title: [
              "Reading observations",
              "Explain the mechanisms of coastal tides",
              "Explain the mechanisms and trade-offs of coastal observations in varying conditions"
            ][index % 3] + " \(index)",
            part: "part-\((index - 1) % 7)", milestone: index <= 140 ? "m1" : "m2",
            hasLab: index <= 203, failedCheck: index == 17,
            state: allNeedReview ? .needsReview : (index == 1 ? .inProgress : .notStarted))
    }
    return .init(
      id: CourseID("coastal-observations-12345678"), goal: "Understand coastal observations",
      builtAt: "2026-11-17T09:30:00.000Z", lessons: lessons,
      milestones: [
        .init(id: "m1", name: "Explain the mechanisms",
              sentences: ["Explain the mechanisms and describe the evidence."],
              lessons: lessons.prefix(140).map(\.id),
              counts: .init(total: 140, needsReview: allNeedReview ? 140 : 0,
                            inProgress: allNeedReview ? 0 : 1)),
        .init(id: "m2", name: "Apply the observations",
              sentences: ["Apply the observations and explain their limits."],
              lessons: lessons.dropFirst(140).map(\.id),
              counts: .init(total: 65, needsReview: allNeedReview ? 65 : 0)),
      ],
      parts: (0..<7).map {
        .init(id: "part-\($0)",
              name: ["Coastal observations and predictions — the complete field book",
                     "A Field Guide to Coastal Observations — complete reference volume, part one",
                     "A Field Guide to Coastal Observations — complete reference volume, part two",
                     "Coastal observations and measurements — a guide to field practice",
                     "Reading the coast — understanding observations and predictions",
                     "Observations in the field", "Field practice and coastal predictions"][$0])
      },
      recommended: allNeedReview ? nil : lessons.first?.id, report: .init(sources: 7),
      needsLook: allNeedReview ? lessons.map(\.id) : []
    )
  }

  @Test(arguments: [false, true])
  func revisitingAMilestoneAndTheReviewListRealizesRowsIncrementally(
    allNeedReview: Bool
  ) async throws {
    let page = Self.page(allNeedReview: allNeedReview)
    let reads = CourseScrollReads(page: page)
    let model = CoursesModel(transport: .init(
      list: { .init() }, page: { _ in await reads.open() },
      lesson: { _, _ in throw ConnectionFailure.invalidResponse },
      evidence: { _, _ in try await reads.evidence() },
      attempt: { _, _ in throw ConnectionFailure.invalidResponse }
    ))
    var realized: Set<String> = []
    var realizedForReview: Set<String> = []
    var evaluations = 0
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 650, height: 800),
      styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: true
    )
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: AnyView(CoursePageView(
      model: model, courseID: page.id, openLesson: { _ in },
      rowBodyEvaluated: { lesson, forReview in
        if forReview {
          realizedForReview.insert(lesson)
        } else {
          realized.insert(lesson)
        }
        evaluations += 1
      },
      delayLoading: { try await Task.sleep(for: $0) }
    )))
    window.contentView = host
    defer {
      host.rootView = AnyView(EmptyView())
      window.contentView = nil
      window.close()
    }
    let deadline = ContinuousClock.now + .seconds(8)
    while model.page == nil || model.pageLoading {
      try Task.checkCancellation()
      guard ContinuousClock.now < deadline else { throw ConnectionFailure.invalidResponse }
      host.layoutSubtreeIfNeeded()
      try await Task.sleep(for: .milliseconds(10))
    }
    host.layoutSubtreeIfNeeded()
    await drain()
    host.layoutSubtreeIfNeeded()
    let scroll = try #require(descendants(host).compactMap { $0 as? NSScrollView }.first)
    let milestoneSize = try #require(page.milestones.first?.lessons.count)
    // Initial load must not eagerly inflate the new review section either.
    var largestBatch = evaluations
    // Down is essential setup: the original nested lazy stacks only rebuilt all 140
    // first-milestone rows together when revisiting it from the second milestone.
    for down in [true, false] {
      var reachedEdge = false
      for _ in 0..<2000 {
        evaluations = 0
        let maximum = max(
          0, (scroll.documentView?.frame.height ?? 0) - scroll.contentView.bounds.height
        )
        let target = min(maximum, max(0, scroll.contentView.bounds.minY + (down ? 20 : -20)))
        scroll.contentView.scroll(to: NSPoint(x: 0, y: target))
        scroll.reflectScrolledClipView(scroll.contentView)
        host.layoutSubtreeIfNeeded()
        await drain()
        host.layoutSubtreeIfNeeded()
        largestBatch = max(largestBatch, evaluations)
        let nextMaximum = max(
          0, (scroll.documentView?.frame.height ?? 0) - scroll.contentView.bounds.height
        )
        if down ? abs(scroll.contentView.bounds.minY - nextMaximum) < 1
          : scroll.contentView.bounds.minY <= 0
        {
          reachedEdge = true
          break
        }
      }
      #expect(reachedEdge, "The test must traverse the whole page in both directions")
    }
    #expect(realized == Set(page.lessons.map(\.id)), "Every lesson must remain reachable")
    #expect(realizedForReview == Set(page.needsLook), "Every review row can be reached")
    #expect(await reads.pageCount == 1)
    #expect(await reads.evidenceCount == 0)
    #expect(largestBatch < milestoneSize,
            "Load or a small scroll step eagerly realized \(largestBatch) row bodies")
    #expect(window.isVisible == false)
    #expect(window.isKeyWindow == false)
  }

  private func drain() async {
    await withCheckedContinuation { continuation in
      DispatchQueue.main.async { continuation.resume() }
    }
  }

  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }
}

private actor CourseScrollReads {
  let page: CoursePage
  private(set) var pageCount = 0
  private(set) var evidenceCount = 0

  init(page: CoursePage) { self.page = page }

  func open() -> CoursePage {
    pageCount += 1
    return page
  }

  func evidence() throws -> CourseEvidence {
    evidenceCount += 1
    throw ConnectionFailure.missing
  }
}
