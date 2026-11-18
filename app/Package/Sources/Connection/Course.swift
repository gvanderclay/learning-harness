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
  /// The attempt was finished with every outcome shown.
  case done
  /// The attempt was finished while some outcomes were not shown. Their reasons are in the
  /// immutable result; a gap is not a wrong answer.
  case finishedWithGaps = "finished-with-gaps"

  case needsReview = "needs-review"
  case claimed

  public var isFinished: Bool { self == .done || self == .finishedWithGaps || self == .needsReview }

  fileprivate var defaultAction: CourseLessonAction {
    if self == .inProgress { return .carryOn }
    return isFinished ? .takeAgain : .start
  }

  fileprivate var defaultStanding: CourseLessonStanding? {
    CourseLessonStanding(rawValue: rawValue)
  }
}

/// The available attempt action, independent of the lesson's demonstrated standing.
public enum CourseLessonAction: String, Equatable, Sendable {
  case start
  case carryOn = "carry-on"
  case takeAgain = "take-again"
}

/// The course's current assessment of a lesson, not the verdict saved with any one attempt.
/// An active retake can carry a standing, and a learner claim never has one.
public enum CourseLessonStanding: String, Equatable, Sendable {
  case done
  case finishedWithGaps = "finished-with-gaps"
  case needsReview = "needs-review"
}

/// A sealed attempt's own terminal state. This is narrower than `CourseLessonState` so a result
/// summary or result cannot claim to be unstarted or still in progress.
public enum CourseAttemptState: String, Sendable, Equatable {
  case done
  case finishedWithGaps = "finished-with-gaps"
}

/// Why a lesson detail could not hold an attempt's finished result. The code is stable; the
/// message is the backend's. Only these conflicts change what the learner should do next.
public enum CourseAttemptConflictCode: String, Sendable, Equatable {
  case busy
  case staleAttempt = "stale-attempt"
  case finishedAttempt = "finished-attempt"
  case unknown
}

public struct CourseAttemptConflict: Error, Equatable, Sendable {
  public let code: CourseAttemptConflictCode
  public let message: String
  public init(code: CourseAttemptConflictCode, message: String) {
    self.code = code
    self.message = message
  }
}

/// What one attempt request answered. A refusal is the backend's own reason and repeating the
/// request cannot succeed, so the page shows it without a Retry.
public enum CourseLessonAttempt: Sendable, Equatable {
  case opened(SessionID)
  /// The lesson exceeds the brief bounds or its material cannot be resolved (422).
  case refused(String)
}

/// One sealed attempt listed on a lesson's details page, newest first. The result itself is
/// read separately and remains readable after a later attempt.
public struct CourseAttemptSummary: Identifiable, Equatable, Sendable {
  public var id: SessionID { session }
  public let session: SessionID
  public let attempt: Int
  /// Epoch milliseconds, as saved in the attempt record.
  public let finishedAt: Double
  public let state: CourseAttemptState
  public init(session: SessionID, attempt: Int, finishedAt: Double, state: CourseAttemptState) {
    self.session = session
    self.attempt = attempt
    self.finishedAt = finishedAt
    self.state = state
  }

  public var finishedDate: Date { Date(timeIntervalSince1970: finishedAt / 1000) }
}

/// One saved public note in a finished result: the tutor's diagnostic summary or an entry the
/// attempt records as taught or misunderstood. `entryRef` identifies the saved conversation
/// entry it came from. The result view shows saved opening feedback and selected teaching
/// excerpts in separate closed disclosures; it does not infer a misunderstanding.
public struct CourseResultNote: Equatable, Sendable {
  public let text: String
  public let entryRef: String
  public init(text: String, entryRef: String) {
    self.text = text
    self.entryRef = entryRef
  }
}

/// One attempt's immutable finished result. It is a saved snapshot, not the current formative
/// evidence: later attempts never rewrite it. A gap is an outcome whose status is not `shown`;
/// it is missing evidence, not a wrong answer.
public struct CourseAttemptResult: Identifiable, Equatable, Sendable {
  public var id: SessionID { session }
  public let session: SessionID
  public let attempt: Int
  /// Epoch milliseconds, as saved in the attempt record.
  public let finishedAt: Double
  public let state: CourseAttemptState
  public let passMark: Double
  /// This attempt's own outcomes in packet order. They are never merged with another course
  /// build's lesson outcomes, even when their texts match.
  public let outcomes: [CourseEvidenceOutcome]
  public let unattributed: [CourseEvidenceExcluded]
  public let status: CourseEvidenceStatus
  public let tutorSummary: CourseResultNote?
  public let taught: [CourseResultNote]
  public let misunderstandings: [CourseResultNote]
  public init(
    session: SessionID, attempt: Int, finishedAt: Double, state: CourseAttemptState,
    passMark: Double, outcomes: [CourseEvidenceOutcome], unattributed: [CourseEvidenceExcluded],
    status: CourseEvidenceStatus, tutorSummary: CourseResultNote?,
    taught: [CourseResultNote] = [], misunderstandings: [CourseResultNote] = []
  ) {
    self.session = session
    self.attempt = attempt
    self.finishedAt = finishedAt
    self.state = state
    self.passMark = passMark
    self.outcomes = outcomes
    self.unattributed = unattributed
    self.status = status
    self.tutorSummary = tutorSummary
    self.taught = taught
    self.misunderstandings = misunderstandings
  }

  public var finishedDate: Date { Date(timeIntervalSince1970: finishedAt / 1000) }
  /// Outcomes this result does not show. The backend's status decides; the app never recomputes
  /// a grade, and an unresolved outcome is not reported as wrong.
  public var gaps: [CourseEvidenceOutcome] {
    outcomes.filter { $0.status != .shown }
  }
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

public struct CourseMilestoneCounts: Equatable, Sendable {
  public let total: Int
  public let done: Int
  public let finishedWithGaps: Int
  public let needsReview: Int
  public let claimed: Int
  /// Active attempts, including retakes whose standing is also counted above.
  public let inProgress: Int

  public init(
    total: Int, done: Int = 0, finishedWithGaps: Int = 0, needsReview: Int = 0,
    claimed: Int = 0, inProgress: Int = 0
  ) {
    self.total = total
    self.done = done
    self.finishedWithGaps = finishedWithGaps
    self.needsReview = needsReview
    self.claimed = claimed
    self.inProgress = inProgress
  }
}

public struct CourseMilestone: Identifiable, Equatable, Sendable {
  public let id: String
  public let name: String
  public let sentences: [String]
  /// Lesson ids in the recommended path's order.
  public let lessons: [String]
  public let counts: CourseMilestoneCounts
  public let reached: Bool
  public init(
    id: String, name: String, sentences: [String], lessons: [String],
    counts: CourseMilestoneCounts? = nil, reached: Bool = false
  ) {
    self.id = id
    self.name = name
    self.sentences = sentences
    self.lessons = lessons
    self.counts = counts ?? .init(total: lessons.count)
    self.reached = reached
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
  public let action: CourseLessonAction
  public let standing: CourseLessonStanding?
  /// The lesson's latest safe attempt, when the backend reports one.
  public let session: SessionID?
  public init(
    id: String, number: String, title: String, part: String, milestone: String,
    hasLab: Bool, failedCheck: Bool, state: CourseLessonState, session: SessionID? = nil,
    action: CourseLessonAction? = nil, standing: CourseLessonStanding? = nil
  ) {
    self.id = id
    self.number = number
    self.title = title
    self.part = part
    self.milestone = milestone
    self.hasLab = hasLab
    self.failedCheck = failedCheck
    self.state = state
    self.action = action ?? state.defaultAction
    self.standing = action == nil ? standing ?? state.defaultStanding : standing
    self.session = session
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
  /// Opaque server identity of this course publication and progress namespace.
  public let courseVersion: String
  public let goal: String
  /// The builder's ISO 8601 build time; parsed for display by `builtDate`.
  public let builtAt: String
  public let lessons: [CourseLessonSummary]
  public let milestones: [CourseMilestone]
  public let parts: [CoursePart]
  public let recommended: String?
  /// Lessons with gaps or a standing of Needs review, in the recommended path's order.
  public let needsLook: [String]
  public let progressAvailable: Bool
  public let claimsAvailable: Bool
  public let report: CourseReport
  public init(
    id: CourseID, goal: String, builtAt: String, lessons: [CourseLessonSummary],
    milestones: [CourseMilestone], parts: [CoursePart], recommended: String?,
    report: CourseReport, needsLook: [String] = [], progressAvailable: Bool = true,
    claimsAvailable: Bool = true, courseVersion: String = ""
  ) {
    self.id = id
    self.courseVersion = courseVersion
    self.goal = goal
    self.builtAt = builtAt
    self.lessons = lessons
    self.milestones = milestones
    self.parts = parts
    self.recommended = recommended
    self.needsLook = needsLook
    self.progressAvailable = progressAvailable
    self.claimsAvailable = claimsAvailable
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
  public let action: CourseLessonAction
  public let standing: CourseLessonStanding?
  /// The build the server observed on this read. Echo it to guard a claim mutation.
  public let build: String
  public let courseVersion: String
  /// Whether Already Known can be marked or undone for this lesson now.
  public let claimAvailable: Bool
  public let progressAvailable: Bool
  /// The canonical session for the active attempt or the latest compatible seal.
  public let session: SessionID?
  /// The live attempt's saved revision. Only an `in-progress` attempt carries one; Finish sends
  /// it back so a changed attempt is refused rather than sealed on stale evidence.
  public let revision: Int?
  /// Every sealed attempt for this course and lesson id, newest first. Older builds may appear;
  /// each result carries its own outcome texts and is never joined to this lesson by position.
  public let results: [CourseAttemptSummary]
  public init(
    id: String, number: String, title: CourseAttributed, goal: CourseAttributed,
    milestone: CourseLessonMilestone, part: CoursePart, outcomes: [CourseAttributed],
    goodPerformance: CourseGoodPerformance?, lab: CourseLab, buildsOn: [CourseLessonLink],
    references: [String], failedCheck: String?, moved: CourseLessonMoved?,
    state: CourseLessonState, session: SessionID? = nil, revision: Int? = nil,
    results: [CourseAttemptSummary] = [], action: CourseLessonAction? = nil,
    standing: CourseLessonStanding? = nil, build: String = "", claimAvailable: Bool = false,
    progressAvailable: Bool = true, courseVersion: String = ""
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
    self.action = action ?? state.defaultAction
    self.standing = action == nil ? standing ?? state.defaultStanding : standing
    self.build = build
    self.courseVersion = courseVersion
    self.claimAvailable = claimAvailable
    self.progressAvailable = progressAvailable
    self.session = session
    self.revision = revision
    self.results = results
  }

  public var currentResultSession: SessionID? { action == .takeAgain ? session : nil }
  public var activeSession: SessionID? { action == .carryOn ? session : nil }
}
