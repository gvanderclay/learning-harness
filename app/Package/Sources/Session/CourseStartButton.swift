import Connection
import SwiftUI

/// The one Start/Carry On action for a lesson, in the course page's next-lesson block and on
/// the lesson's details page. A failed request leaves the page in place: the backend's own
/// message appears under the button, and a retry is offered only when repeating could succeed.
struct CourseStartButton: View {
  let attemptAction: CourseLessonAction
  /// A request or the open after it is unfinished; every start button is disabled.
  let busy: Bool
  /// The latest failure, when it belongs to this lesson.
  let failure: CourseLessonStartFailure?
  let start: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Button(CourseText.startLabel(attemptAction, failure: failure), action: start)
        .buttonStyle(.borderedProminent)
        .disabled(busy || refused)
        .help(help)
      if let failure {
        Label(failure.message, systemImage: "exclamationmark.triangle")
          .foregroundStyle(.red)
          .textSelection(.enabled)
      }
    }
  }

  private var retrying: Bool { failure?.canRetry == true }
  /// A refused lesson cannot succeed on a retry, so its button never invites one.
  private var refused: Bool { failure.map { !$0.canRetry } ?? false }

  private var help: String {
    if refused { return "This lesson cannot be started as it stands." }
    if retrying { return "Try the same request again." }
    switch attemptAction {
    case .carryOn:
      return "Carry on with this lesson in the same conversation."
    case .takeAgain:
      return "Open this lesson's finished result."
    case .start:
      return "Start this lesson and its first question."
    }
  }
}
