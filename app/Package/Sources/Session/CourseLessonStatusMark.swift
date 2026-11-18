import Connection
import SwiftUI

struct CourseLessonStatusMark: View {
  let state: CourseLessonState

  var body: some View {
    Label(CourseText.state(state), systemImage: symbol)
      .labelStyle(.titleAndIcon)
      .fontWeight(state == .needsReview ? .semibold : .regular)
      .foregroundStyle(style)
  }

  private var symbol: String {
    switch state {
    case .notStarted: "circle"
    case .inProgress: "circle.lefthalf.filled"
    case .done: "checkmark.circle"
    case .finishedWithGaps: "circle.dashed"
    case .needsReview: "arrow.clockwise"
    case .claimed: "bookmark"
    }
  }

  private var style: AnyShapeStyle {
    switch state {
    case .done, .inProgress: AnyShapeStyle(.tint)
    case .needsReview: AnyShapeStyle(.primary)
    default: AnyShapeStyle(.secondary)
    }
  }
}
