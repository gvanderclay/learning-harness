import Foundation

/// The card can leave the view tree before its accepted command finishes reconnecting.
@MainActor
final class QuestionSubmission {
  private var task: Task<Void, Never>?

  @discardableResult
  func start(_ submit: @escaping @MainActor () async -> Void) -> Task<Void, Never> {
    task?.cancel()
    let next = Task { await submit() }
    task = next
    return next
  }

  func disappear(result: CardResult?) {
    // An authoritative result is completion of the card, not cancellation of
    // the in-flight acceptance/reconnect that delivered it.
    if result == nil { task?.cancel() }
  }
}
