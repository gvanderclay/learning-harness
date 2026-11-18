import Connection
import Foundation
import Testing
@testable import Session

struct CourseTextTests {
  private static let locale = Locale(identifier: "en_US")

  private func page(builtAt: String = "2026-11-17T09:30:00.000Z",
                    sources: Int = 1) -> CoursePage {
    .init(
      id: CourseID("tides-5f3a9c21"), goal: "Understand tides", builtAt: builtAt,
      lessons: [
        .init(id: "c1-l1", number: "1.1", title: "The Moon and the ocean", part: "part-1",
              milestone: "m1", hasLab: true, failedCheck: false, state: .notStarted),
        .init(id: "c2-l1", number: "2.1", title: "The tidal day", part: "part-2",
              milestone: "m2", hasLab: false, failedCheck: true, state: .notStarted),
      ],
      milestones: [], parts: [], recommended: "c1-l1",
      report: .init(sources: sources)
    )
  }

  @Test func builtLineReadsTheLongDateAndSourceCount() {
    #expect(CourseText.built(page(), locale: Self.locale)
      == "Built November 17, 2026 from 1 source.")
    #expect(CourseText.built(page(sources: 3), locale: Self.locale)
      == "Built November 17, 2026 from 3 sources.")
  }

  @Test func anUnparseableBuildTimeStaysVisible() {
    #expect(CourseText.built(page(builtAt: "not a date"), locale: Self.locale)
      == "Built not a date from 1 source.")
  }

  @Test func costMarksAPartialTotal() {
    #expect(CourseText.cost(.init(dollars: 1.25), locale: Self.locale) == "Cost $1.25.")
    #expect(CourseText.cost(.init(dollars: 1.25, dollarsPartial: true), locale: Self.locale)
      == "Cost $1.25 (partial).")
  }

  @Test func leftOutAndNotBuiltCountsAppearOnlyWhenThereAreAny() {
    let empty = CourseReport()
    #expect(CourseText.leftOut(empty) == nil)
    #expect(CourseText.notBuilt(empty) == nil)
    let report = CourseReport(
      leftOut: [.init(reason: "Not about tides.", units: ["a", "b"]),
                .init(reason: "Repeats.", units: ["c"])],
      notBuilt: [.init(chapter: 4, title: "Tides in the solar system", reason: "Ended.")]
    )
    #expect(CourseText.leftOut(report) == "3 units left out")
    #expect(CourseText.notBuilt(report) == "1 chapter not built")
  }

  @Test func lessonLabelsUseThePageAndFallBackToTheIdentifier() {
    let page = page()
    #expect(CourseText.lessonLabel("c1-l1", in: page) == "1.1 The Moon and the ocean")
    #expect(CourseText.lessonLabel("c9-l9", in: page) == "c9-l9")
    #expect(CourseText.lessonLabel("c9-l9", in: nil) == "c9-l9")
    #expect(CourseText.moveLine(.init(lesson: "c2-l1", after: "c1-l1", reason: "Needs it."),
                                in: page)
        == "2.1 The tidal day moved after 1.1 The Moon and the ocean")
  }

  @Test func lessonCountIsSingularForOne() {
    #expect(CourseText.lessons(1) == "1 lesson")
    #expect(CourseText.lessons(8) == "8 lessons")
  }

  @Test func inProgressCountsAppearOnlyAboveZero() {
    #expect(CourseText.lessons(8, inProgress: 0) == "8 lessons")
    #expect(CourseText.lessons(8, inProgress: 2) == "8 lessons · 2 in progress")
    #expect(CourseText.lessons(1, inProgress: 1) == "1 lesson · 1 in progress")
  }

  @Test func theButtonFollowsTheAvailableAction() {
    #expect(CourseText.startLabel(.start) == "Start")
    #expect(CourseText.startLabel(.carryOn) == "Carry On")
    #expect(CourseText.startLabel(.takeAgain) == "View result")
  }

  @Test func milestoneStandingAndActivityAreSeparate() {
    let counts = CourseMilestoneCounts(
      total: 7, done: 3, finishedWithGaps: 1, needsReview: 1, claimed: 1, inProgress: 2
    )
    #expect(CourseText.milestoneCounts(counts)
      == "3 of 7 done · 1 with gaps · 1 to review · 1 marked already known")
    #expect(CourseText.milestoneActivity(counts.inProgress) == "2 active attempts")
    #expect(CourseText.milestoneCounts(.init(total: 2)) == "0 of 2 done")
    #expect(CourseText.needsLook(1) == "1 lesson needs another look")
    #expect(CourseText.needsLook(2) == "2 lessons need another look")
  }

  @Test func aRetryableFailureBecomesRetryAndARefusalDoesNot() {
    let retryable = CourseLessonStartFailure(
      lesson: "c1-l1", message: "This creation id already names a different session.",
      canRetry: true
    )
    #expect(CourseText.startLabel(.start, failure: retryable) == "Retry")
    #expect(CourseText.startLabel(.carryOn, failure: retryable) == "Retry")
    let refused = CourseLessonStartFailure(
      lesson: "c1-l1", message: "The lesson exceeds the brief bounds.", canRetry: false
    )
    #expect(CourseText.startLabel(.start, failure: refused) == "Start",
            "A refused lesson offers no Retry")
    #expect(CourseText.startLabel(.carryOn, failure: refused) == "Carry On")
  }

  @Test func theReportSummaryCountsOnlyWhatTheBuildLeft() {
    #expect(CourseText.issues(.init()) == nil)
    let report = CourseReport(
      failed: [.init(lesson: "c2-l1", reason: "One outcome.")],
      gaps: ["No amphidromic points.", "No tide gauges."],
      leftOut: [.init(reason: "Not about tides.", units: ["a", "b"])],
      moved: [.init(lesson: "c2-l1", after: "c1-l1", reason: "Needs the Moon first."),
              .init(lesson: "c1-l1", after: "c2-l1", reason: "Needs the day first.")],
      notBuilt: [.init(chapter: 4, title: "Tides in the solar system", reason: "Ended.")]
    )
    #expect(CourseText.issues(report)
      ==
      "1 lesson failed the check · 2 units left out · 1 chapter not built · 2 lessons moved · 2 gaps")
    #expect(CourseText.issues(.init(gaps: ["No tide gauges."])) == "1 gap")
  }

  @Test func theNextLessonLineNamesItsPlace() {
    let lesson = page().lessons[0]
    #expect(CourseText.nextLesson(lesson, part: "Foundations", milestone: "Explain the causes")
      == "Next lesson · 1.1 · Foundations · Explain the causes")
  }

  @Test func aMilestoneWithoutSentencesSaysSo() {
    #expect(CourseText.milestoneSentences([])
      == ["The builder wrote no sentences for this milestone."])
    #expect(CourseText.milestoneSentences(["Explain the bulges.", "Name the force."])
      == ["Explain the bulges.", "Name the force."])
  }
}
