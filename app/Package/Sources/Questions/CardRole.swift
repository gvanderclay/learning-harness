import Foundation

/// How a teacher question arrives. Predictions are open before the teaching; checks arrive
/// collapsed behind "Check your understanding" until the learner opens them.
public enum CardRole: Sendable, Equatable {
  case none, predict, check

  var label: String? {
    switch self {
    case .none: nil
    case .predict: "Prediction"
    case .check: "Check"
    }
  }
}
