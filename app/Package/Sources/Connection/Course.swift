import Foundation

/// The builder's course folder id: lowercase words, a dash, then eight hex characters.
public struct CourseID: Hashable, Sendable {
  public let value: String
  public init(_ value: String) { self.value = value }

  public var isValid: Bool {
    value.wholeMatch(of: /[a-z0-9][a-z0-9-]*-[a-f0-9]{8}/) != nil
  }
}

/// Where a course sentence came from. The builder's own text is marked in the UI.
public enum CourseOrigin: String, Sendable, Equatable {
  case source
  case builder
}

public struct CourseAttributed: Equatable, Sendable {
  public let text: String
  public let origin: CourseOrigin
  public init(text: String, origin: CourseOrigin) {
    self.text = text
    self.origin = origin
  }
}

public enum CourseLessonState: String, Sendable, Equatable {
  case notStarted = "not-started"
  case inProgress = "in-progress"
}

/// What one attempt request answered. A refusal is the backend's own reason and repeating the
/// request cannot succeed, so the page shows it without a Retry.
public enum CourseLessonAttempt: Sendable, Equatable {
  case opened(SessionID)
  /// The lesson exceeds the brief bounds or its material cannot be resolved (422).
  case refused(String)
}

public struct CourseSummary: Identifiable, Equatable, Sendable {
  public let id: CourseID
  public let goal: String
  public let lessons: Int
  public let inProgress: Int
  public init(id: CourseID, goal: String, lessons: Int, inProgress: Int) {
    self.id = id
    self.goal = goal
    self.lessons = lessons
    self.inProgress = inProgress
  }
}

public struct CourseList: Equatable, Sendable {
  public let courses: [CourseSummary]
  public let unavailable: Int
  public init(courses: [CourseSummary] = [], unavailable: Int = 0) {
    self.courses = courses
    self.unavailable = unavailable
  }
}

public struct CoursePart: Identifiable, Equatable, Sendable {
  public let id: String
  public let name: String
  public init(id: String, name: String) {
    self.id = id
    self.name = name
  }
}

public struct CourseMilestone: Identifiable, Equatable, Sendable {
  public let id: String
  public let name: String
  public let sentences: [String]
  /// Lesson ids in the recommended path's order.
  public let lessons: [String]
  public init(id: String, name: String, sentences: [String], lessons: [String]) {
    self.id = id
    self.name = name
    self.sentences = sentences
    self.lessons = lessons
  }
}

public struct CourseLessonSummary: Identifiable, Equatable, Sendable {
  public let id: String
  public let number: String
  public let title: String
  public let part: String
  public let milestone: String
  public let hasLab: Bool
  public let failedCheck: Bool
  public let state: CourseLessonState
  public init(
    id: String, number: String, title: String, part: String, milestone: String,
    hasLab: Bool, failedCheck: Bool, state: CourseLessonState
  ) {
    self.id = id
    self.number = number
    self.title = title
    self.part = part
    self.milestone = milestone
    self.hasLab = hasLab
    self.failedCheck = failedCheck
    self.state = state
  }
}

public struct CourseFailedLesson: Equatable, Sendable {
  public let lesson: String
  public let reason: String
  public init(lesson: String, reason: String) {
    self.lesson = lesson
    self.reason = reason
  }
}

public struct CourseCheck: Equatable, Sendable {
  public let check: String
  public let lesson: String?
  public let reason: String
  public init(check: String, lesson: String?, reason: String) {
    self.check = check
    self.lesson = lesson
    self.reason = reason
  }
}

public struct CourseLeftOut: Equatable, Sendable {
  public let reason: String
  public let units: [String]
  public init(reason: String, units: [String]) {
    self.reason = reason
    self.units = units
  }
}

public struct CourseNotBuilt: Identifiable, Equatable, Sendable {
  public let chapter: Int
  public let title: String
  public let reason: String
  public var id: Int { chapter }
  public init(chapter: Int, title: String, reason: String) {
    self.chapter = chapter
    self.title = title
    self.reason = reason
  }
}

public struct CourseMove: Equatable, Sendable {
  public let lesson: String
  public let after: String
  public let reason: String
  public init(lesson: String, after: String, reason: String) {
    self.lesson = lesson
    self.after = after
    self.reason = reason
  }
}

public struct CourseReport: Equatable, Sendable {
  public let checks: [CourseCheck]
  public let dollars: Double
  public let dollarsPartial: Bool
  public let failed: [CourseFailedLesson]
  public let gaps: [String]
  public let leftOut: [CourseLeftOut]
  public let moved: [CourseMove]
  public let notBuilt: [CourseNotBuilt]
  public let sources: Int
  public init(
    checks: [CourseCheck] = [], dollars: Double = 0, dollarsPartial: Bool = false,
    failed: [CourseFailedLesson] = [], gaps: [String] = [], leftOut: [CourseLeftOut] = [],
    moved: [CourseMove] = [], notBuilt: [CourseNotBuilt] = [], sources: Int = 0
  ) {
    self.checks = checks
    self.dollars = dollars
    self.dollarsPartial = dollarsPartial
    self.failed = failed
    self.gaps = gaps
    self.leftOut = leftOut
    self.moved = moved
    self.notBuilt = notBuilt
    self.sources = sources
  }
}

public struct CoursePage: Identifiable, Equatable, Sendable {
  public let id: CourseID
  public let goal: String
  /// The builder's ISO 8601 build time; parsed for display by `builtDate`.
  public let builtAt: String
  public let lessons: [CourseLessonSummary]
  public let milestones: [CourseMilestone]
  public let parts: [CoursePart]
  public let recommended: String?
  public let report: CourseReport
  public init(
    id: CourseID, goal: String, builtAt: String, lessons: [CourseLessonSummary],
    milestones: [CourseMilestone], parts: [CoursePart], recommended: String?,
    report: CourseReport
  ) {
    self.id = id
    self.goal = goal
    self.builtAt = builtAt
    self.lessons = lessons
    self.milestones = milestones
    self.parts = parts
    self.recommended = recommended
    self.report = report
  }

  public var builtDate: Date? {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = formatter.date(from: builtAt) { return date }
    formatter.formatOptions = [.withInternetDateTime]
    return formatter.date(from: builtAt)
  }

  public func lesson(_ id: String) -> CourseLessonSummary? {
    lessons.first { $0.id == id }
  }

  public func partName(_ id: String) -> String {
    parts.first { $0.id == id }?.name ?? id
  }

  public func milestoneName(_ id: String) -> String {
    milestones.first { $0.id == id }?.name ?? id
  }
}

public struct CourseLessonLink: Equatable, Sendable {
  public let lesson: String
  public let number: String
  public let title: String
  public init(lesson: String, number: String, title: String) {
    self.lesson = lesson
    self.number = number
    self.title = title
  }
}

public struct CourseGoodPerformance: Equatable, Sendable {
  /// The milestone sentence this lesson's line applies.
  public let sentence: String
  public let text: String
  public init(sentence: String, text: String) {
    self.sentence = sentence
    self.text = text
  }
}

public struct CourseLabDescription: Equatable, Sendable {
  public let build: String
  public let measure: String
  public let shows: [Int]
  public let from: String
  public let origin: CourseOrigin
  public let continues: CourseLessonLink?
  public init(
    build: String, measure: String, shows: [Int], from: String, origin: CourseOrigin,
    continues: CourseLessonLink?
  ) {
    self.build = build
    self.measure = measure
    self.shows = shows
    self.from = from
    self.origin = origin
    self.continues = continues
  }
}

public enum CourseLab: Equatable, Sendable {
  case lab(CourseLabDescription)
  case none(reason: String)
}

public struct CourseLessonMilestone: Equatable, Sendable {
  public let id: String
  public let name: String
  public let origin: CourseOrigin
  public init(id: String, name: String, origin: CourseOrigin) {
    self.id = id
    self.name = name
    self.origin = origin
  }
}

public struct CourseLessonMoved: Equatable, Sendable {
  public let after: String
  public let reason: String
  public init(after: String, reason: String) {
    self.after = after
    self.reason = reason
  }
}

public struct CourseLessonDetail: Identifiable, Equatable, Sendable {
  public let id: String
  public let number: String
  public let title: CourseAttributed
  public let goal: CourseAttributed
  public let milestone: CourseLessonMilestone
  public let part: CoursePart
  public let outcomes: [CourseAttributed]
  public let goodPerformance: CourseGoodPerformance?
  public let lab: CourseLab
  public let buildsOn: [CourseLessonLink]
  public let references: [String]
  public let failedCheck: String?
  public let moved: CourseLessonMoved?
  public let state: CourseLessonState
  public init(
    id: String, number: String, title: CourseAttributed, goal: CourseAttributed,
    milestone: CourseLessonMilestone, part: CoursePart, outcomes: [CourseAttributed],
    goodPerformance: CourseGoodPerformance?, lab: CourseLab, buildsOn: [CourseLessonLink],
    references: [String], failedCheck: String?, moved: CourseLessonMoved?,
    state: CourseLessonState
  ) {
    self.id = id
    self.number = number
    self.title = title
    self.goal = goal
    self.milestone = milestone
    self.part = part
    self.outcomes = outcomes
    self.goodPerformance = goodPerformance
    self.lab = lab
    self.buildsOn = buildsOn
    self.references = references
    self.failedCheck = failedCheck
    self.moved = moved
    self.state = state
  }
}
