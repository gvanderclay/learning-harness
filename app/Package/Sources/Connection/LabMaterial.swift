import Foundation

/// A lab spec the tutor was actually given, saved in the conversation so the learner can
/// inspect it. Reading a spec for reference is not a choice; only `chosen` associates a lab.
public struct LabMaterial: Sendable, Equatable {
  public enum Source: Sendable, Equatable { case read, chosen }
  public let lab: String
  public let source: Source
  public let text: String
  public init(lab: String, source: Source, text: String) {
    self.lab = lab
    self.source = source
    self.text = text
  }
}
