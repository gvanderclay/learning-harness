import Foundation

public struct Assessment: Sendable, Equatable {
  public struct Strand: Sendable, Equatable {
    public let name: String
    public let assessment: String
    public init(name: String, assessment: String) {
      self.name = name
      self.assessment = assessment
    }
  }
  public let strands: [Strand]
  public let summary: String?
  public let forLearner: String?
  public init(strands: [Strand], summary: String? = nil, forLearner: String?) {
    self.strands = strands
    self.summary = summary
    self.forLearner = forLearner
  }
}
