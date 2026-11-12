public struct PracticeConclusion: Sendable, Equatable {
  public let problemID: String
  public let outcome: String
  public let verdict: String
  public let solution: String
  public let mode: String
  public let targets: [String]
  public let rung: String?
  public let missClass: String?
  public let retest: Bool

  public init(problemID: String, outcome: String, verdict: String, solution: String,
              mode: String, targets: [String], rung: String?, missClass: String?, retest: Bool) {
    self.problemID = problemID
    self.outcome = outcome
    self.verdict = verdict
    self.solution = solution
    self.mode = mode
    self.targets = targets
    self.rung = rung
    self.missClass = missClass
    self.retest = retest
  }

  public var outcomeLabel: String {
    switch outcome {
    case "solved": "Solved"
    case "solvedWithHints": "Solved with hints"
    case "movedOn": "Moved on"
    case "surrendered": "Surrendered"
    default: outcome
    }
  }
}
