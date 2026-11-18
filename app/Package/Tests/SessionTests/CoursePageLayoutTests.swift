import AppKit
import Connection
import SwiftUI
import Testing
@testable import Session

/// The lesson row keeps the part name beside the title when it fits and moves it under the
/// title at the 480 pt content minimum (424 pt inside the 28 pt gutters), with no sideways scroll.
@MainActor
struct CoursePageLayoutTests {
  private static let lesson = CourseLessonSummary(
    id: "c2-l3", number: "2.3", title: "Local effects: bays and estuaries",
    part: "Tides and the coast", milestone: "m2", hasLab: true, failedCheck: true,
    state: .notStarted
  )

  private var row: some View {
    CourseLessonRow(lesson: Self.lesson, part: "Tides and the coast", moved: true) {}
  }

  @Test func thePartMovesUnderTheTitleAtTheContentMinimum() {
    let controller = NSHostingController(rootView: row)
    let wide = controller.sizeThatFits(in: NSSize(width: 924, height: 10_000))
    let narrow = controller.sizeThatFits(in: NSSize(width: 424, height: 10_000))
    #expect(narrow.width <= 424, "The row must not scroll sideways")
    #expect(narrow.height > wide.height, "The narrow row stacks the part under the title")
  }

  @Test func theRowReadsItsMarksInTheAccessibilityLabel() {
    #expect(
      CourseLessonRow.label(Self.lesson, part: "Tides and the coast", moved: true)
        == "2.3 Local effects: bays and estuaries, Tides and the coast, not started, has a lab, failed the check, moved out of the source order"
    )
    let plain = CourseLessonSummary(
      id: "c1-l1", number: "1.1", title: "The Moon and the ocean", part: "The Moon",
      milestone: "m1", hasLab: false, failedCheck: false, state: .notStarted
    )
    #expect(CourseLessonRow.label(plain, part: "The Moon", moved: false)
      == "1.1 The Moon and the ocean, The Moon, not started")
    #expect(CourseLessonRow.label(plain, part: "The Moon", moved: false, showsState: false)
      == "1.1 The Moon and the ocean, The Moon")
  }

  @Test func theReviewRowShowsStandingWithoutHidingItsActiveRetake() {
    let retake = CourseLessonSummary(
      id: "c2-l1", number: "2.1", title: "The tidal day", part: "Prediction",
      milestone: "m2", hasLab: false, failedCheck: false, state: .inProgress,
      action: .carryOn, standing: .needsReview
    )
    #expect(CourseLessonRow.label(retake, part: "Prediction", moved: false, forReview: true)
      == "2.1 The tidal day, Prediction, needs review, in progress")
    #expect(CourseLessonRow.label(retake, part: "Prediction", moved: false)
      == "2.1 The tidal day, Prediction, in progress")
  }
}
