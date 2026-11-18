import Foundation

/// Which evidence rules an attempt was saved under. An attempt from before the policy is
/// unscored, not a set of misses, so its outcomes carry no scores.
public enum CourseEvidenceStatus: String, Sendable, Equatable {
  case observed
  case unscoredLegacy = "unscored-legacy"
}

/// What one outcome shows in this attempt's current formative view.
public enum CourseOutcomeStatus: String, Sendable, Equatable {
  case shown
  case notShown = "not-shown"
  case unresolved
}

/// The backend's reason for one outcome's status. The learner-facing wording is the app's.
public enum CourseOutcomeReason: String, Sendable, Equatable {
  case shown
  case noEligibleEvidence = "no-eligible-evidence"
  case belowPassMark = "below-pass-mark"
  case needsOwnWords = "needs-own-words"
  case ownWordsWindowPolicy = "own-words-window-policy"
  case unresolvedEvidence = "unresolved-evidence"
}

public enum CourseEvidenceFormat: String, Sendable, Equatable {
  case choice
  case ownWords = "own-words"
}

public enum CourseEvidencePhase: String, Sendable, Equatable {
  case probe
  case teach
}

/// Why a saved answer did not count. The backend sends this high-level classification only:
/// no answer key, explanation used as a grading key or private grading rationale.
public enum CourseEvidenceExclusion: String, Sendable, Equatable {
  case skipped
  case dontKnowPolicy = "dont-know-policy"
  case unsupportedResponse = "unsupported-response"
  case prediction
  case notAnOutcomeCheck = "not-an-outcome-check"
  case unboundDiagnostic = "unbound-diagnostic"
  case supersededBrief = "superseded-brief"
  case unsourcedDiagnostic = "unsourced-diagnostic"
  case judgmentMissing = "judgment-missing"
  case belowStandard = "below-standard"
  case hinted
  case eligibilityUncertain = "eligibility-uncertain"
  case partialCreditPolicy = "partial-credit-policy"
  case gradeUncertain = "grade-uncertain"
}

/// One answer the current score counts, in the order the score reads them. Its question and the
/// learner's own response are exactly what was saved; the app renders them as inert text.
public struct CourseEvidenceAnswer: Identifiable, Equatable, Sendable {
  public var id: String { answerRef }
  public let answerRef: String
  public let questionId: String
  /// Epoch milliseconds, as saved in the attempt record.
  public let answeredAt: Double
  public let correct: Bool
  public let format: CourseEvidenceFormat
  public let phase: CourseEvidencePhase
  public let question: String
  public let questionDetails: String?
  /// The selected option labels, or the learner's own-words text.
  public let response: [String]
  /// The attempt that saved this answer, when the read carries cross-attempt provenance.
  public let session: SessionID?
  public init(
    answerRef: String, questionId: String, answeredAt: Double, correct: Bool,
    format: CourseEvidenceFormat, phase: CourseEvidencePhase, question: String,
    questionDetails: String?, response: [String], session: SessionID? = nil
  ) {
    self.answerRef = answerRef
    self.questionId = questionId
    self.answeredAt = answeredAt
    self.correct = correct
    self.format = format
    self.phase = phase
    self.question = question
    self.questionDetails = questionDetails
    self.response = response
    self.session = session
  }

  public var answeredDate: Date { Date(timeIntervalSince1970: answeredAt / 1000) }
}

/// One answer the current score does not count, with the backend's reason and no question text,
/// because the protected read does not return the question for an excluded answer.
public struct CourseEvidenceExcluded: Identifiable, Equatable, Sendable {
  public var id: String { answerRef }
  public let answerRef: String
  public let questionId: String
  /// Epoch milliseconds, as saved in the attempt record.
  public let answeredAt: Double
  public let reason: CourseEvidenceExclusion
  /// The attempt that saved this answer, when the read carries cross-attempt provenance.
  public let session: SessionID?
  public init(answerRef: String, questionId: String, answeredAt: Double,
              reason: CourseEvidenceExclusion, session: SessionID? = nil) {
    self.answerRef = answerRef
    self.questionId = questionId
    self.answeredAt = answeredAt
    self.reason = reason
    self.session = session
  }

  public var answeredDate: Date { Date(timeIntervalSince1970: answeredAt / 1000) }
}

/// One of the lesson's outcomes, in the lesson packet's order, with what this attempt currently
/// shows. `score` is nil when no saved answer is eligible; that is not a wrong answer.
public struct CourseEvidenceOutcome: Identifiable, Equatable, Sendable {
  public var id: Int { outcome }
  /// The 1-based outcome number saved in the lesson packet.
  public let outcome: Int
  public let text: String
  public let status: CourseOutcomeStatus
  public let reason: CourseOutcomeReason
  public let score: Double?
  /// At most the five answers the score reads, oldest first.
  public let window: [CourseEvidenceAnswer]
  public let excluded: [CourseEvidenceExcluded]
  public init(
    outcome: Int, text: String, status: CourseOutcomeStatus, reason: CourseOutcomeReason,
    score: Double?, window: [CourseEvidenceAnswer], excluded: [CourseEvidenceExcluded]
  ) {
    self.outcome = outcome
    self.text = text
    self.status = status
    self.reason = reason
    self.score = score
    self.window = window
    self.excluded = excluded
  }
}

/// The current formative view of one course attempt. It is derived from the immutable saved
/// attempt each time it is read and can change as more evidence is saved; it is not a final
/// result, a lesson completion or a mastery credential.
public struct CourseEvidence: Equatable, Sendable {
  public let status: CourseEvidenceStatus
  /// The score an outcome must reach, as the backend reports it for this display.
  public let passMark: Double
  public let outcomes: [CourseEvidenceOutcome]
  /// Answers that belong to no outcome, such as a prediction, with their high-level reasons.
  public let unattributed: [CourseEvidenceExcluded]
  /// The attempt this current view was derived from, when the read identifies it.
  public let session: SessionID?
  /// The saved attempt revision this view was derived from, when the read identifies it.
  public let revision: Int?
  public init(
    status: CourseEvidenceStatus, passMark: Double, outcomes: [CourseEvidenceOutcome],
    unattributed: [CourseEvidenceExcluded], session: SessionID? = nil, revision: Int? = nil
  ) {
    self.status = status
    self.passMark = passMark
    self.outcomes = outcomes
    self.unattributed = unattributed
    self.session = session
    self.revision = revision
  }
}
