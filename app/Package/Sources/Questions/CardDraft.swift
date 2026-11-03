import Foundation

public struct CardDraft: Sendable, Equatable {
  public var selected: Set<String> = []
  public var dontKnow = false
  public var text = ""
  public var other = ""
  public var thinking = ""
  public var thinkingWhileReading = ""
  public var confidenceIndex = 2
  public init() {}
}
