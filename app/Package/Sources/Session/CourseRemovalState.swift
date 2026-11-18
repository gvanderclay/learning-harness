import Connection
import Foundation

/// A window's one prompt, tied to a selected publication and one server-prepared proof.
public struct CourseRemovalPrompt: Equatable, Sendable {
  public let course: CourseID
  public let action: CourseRemovalAction
  public let goal: String
  let id: UUID
  let courseVersion: String
  let proof: String

  public var title: String {
    switch action {
    case .reset: "Reset “\(goal)”?"
    case .delete: "Delete “\(goal)”?"
    }
  }

  public var message: String {
    switch action {
    case .reset:
      "All lesson attempts, conversations, results, scores and Already Known marks will be permanently deleted. The course, its level and archived sources will stay."
    case .delete:
      "The course itself and all its lesson attempts, conversations, results, scores and Already Known marks will be permanently deleted. Its sources will stay in the shared archive."
    }
  }
}

extension CourseRemovalAction {
  public var confirmationLabel: String {
    switch self {
    case .reset: "Reset Course"
    case .delete: "Delete Course"
    }
  }
}

/// A selection may be kept only when the read identifies the expected publication.
/// Never open a new course just because it reuses the old folder name.
public struct CourseRemovalResolution: Equatable, Sendable {
  public let course: CourseID
  public let previousVersion: String
  public let receipt: CourseRemovalReceipt?
  public let leaveCourse: Bool
  let id: UUID
}

/// Local windows share a backend, not global course identities. A slug in another
/// learning root, or a different publication with that slug, is not the removed course.
public struct CourseRemovalBroadcast: Sendable {
  public let storeID: String
  public let change: CourseRemovalResolution

  public init(storeID: String, change: CourseRemovalResolution) {
    self.storeID = storeID
    self.change = change
  }

  public func belongs(to storeID: String?) -> Bool { !self.storeID.isEmpty && self
    .storeID == storeID }

  public func invalidates(course: CourseID?, version: String?) -> Bool {
    change.course == course && change.previousVersion == version
      && (change.receipt != nil || change.leaveCourse)
  }
}

struct CourseRemovalCheck: Equatable, Sendable {
  enum Outcome: Equatable, Sendable {
    case returned(CourseRemovalReceipt)
    case refused(CourseRemovalRefusal)
    case uncertain
  }

  let course: CourseID
  let courseVersion: String
  let goal: String
  let id: UUID
  let outcome: Outcome
}

extension CourseRemovalRefusal {
  var guidance: String {
    switch self {
    case .busy:
      "This course is busy. Wait for its lesson or build work to finish, then open the course menu again."
    case .staleCourse, .staleConfirmation:
      "The course or its progress changed. Review the current course before confirming a new action."
    case .referenced:
      "Review or separate practice still uses a lesson attempt in this course. Nothing was changed. Suspending a Review item doesn’t remove its link."
    case .unsupportedLayout:
      "This course’s saved files couldn’t be verified. They were left untouched."
    case .missing:
      "This course is no longer available."
    case .unauthorized:
      "The course action isn’t authorized. Relaunch the app before trying again."
    case .invalid:
      "The course action was refused. Reload the course before making any changes."
    }
  }
}
