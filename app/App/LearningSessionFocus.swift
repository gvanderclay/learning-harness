import Session
import SwiftUI

private struct LearningSessionKey: FocusedValueKey {
  typealias Value = SessionModel
}

extension FocusedValues {
  var learningSession: SessionModel? {
    get { self[LearningSessionKey.self] }
    set { self[LearningSessionKey.self] = newValue }
  }
}
