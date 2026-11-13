import AppKit
import Connection
import SwiftUI
import Testing

@testable import Session

@Suite(.serialized)
@MainActor
struct MissingReplyPresentationTests {
  @Test(
    .timeLimit(.minutes(1)),
    arguments: ["missing-light", "missing-dark", "stalled-light", "stalled-dark"]
  )
  func missingReplyShowsNoticeAndTryAgainUsesContinue(kind: String) async throws {
    let dark = kind.hasSuffix("dark")
    let silent = kind.hasPrefix("missing")
    let notice = silent ? "The tutor didn't reply" : "The tutor stopped before asking the next question."
    OffscreenReadingHost.requestAccessibilityTree()
    let backend = RecoveryBackend()
    await backend.configure(history: [
      .text(id: "answer", author: .learner, text: "Saved answer", failed: false)
    ], recovery: silent ? .missing(TurnID("missing")) : .stalled(TurnID("stalled")), phase: .teach)
    let posted = AsyncStream<Void>.makeStream()
    let model = SessionModel(transport: .init(
      watch: { try await backend.watch($0) },
      submit: { session, command, action in
        let acceptance = try await backend.submit(session, command, action)
        posted.continuation.yield(())
        return acceptance
      }, abort: { _ in }
    ))
    let fixture = OffscreenReadingHost()
    defer { model.close(); posted.continuation.finish(); fixture.close() }
    fixture.host.rootView = AnyView(SessionView(model: model))
    fixture.host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await model.open(SessionID("saved"))
    try await fixture.wait("Missing reply recovery") { model.canContinue }
    #expect(await backend.posts.isEmpty, "Opening/recovery never starts inference")
    try await fixture.wait("Visible missing reply notice and action") {
      guard labels(fixture.host).contains(notice),
            let button = try? fixture.accessibilityElement("Try again") else { return false }
      return button.value(forKey: "accessibilityEnabled") as? Bool == true
    }
    let retry = try fixture.accessibilityElement("Try again")
    #expect(retry.value(forKey: "accessibilityEnabled") as? Bool == true)
    #expect(model.canSend == false)
    #expect(model.canRetryReply == false)
    #expect(!fixture.window.isVisible)
    _ = retry.perform(NSSelectorFromString("accessibilityPerformPress"))
    for await _ in posted.stream { break }
    try await fixture.wait("Try again command completed") {
      !model.isSubmitting && model.recovery == .none
    }
    #expect(model.error == nil)
    let posts = await backend.posts
    #expect(posts.count == 1)
    #expect(posts.first?.2 == .continueInterrupted)
    model.apply(.started(TurnID("retry")))
    #expect(model.isRunning)
    try await fixture.wait("Notice clears during new run") {
      !labels(fixture.host).contains(notice) &&
        (try? fixture.accessibilityElement("Try again")) == nil
    }
  }

  @Test(arguments: ["pending", "running", "disconnected"])
  func tryAgainRespectsExistingContinueGates(state: String) async throws {
    let backend = RecoveryBackend()
    await backend.configure(recovery: .missing(TurnID("missing")))
    let model = SessionModel(transport: backend.transport)
    defer { model.close() }
    try await model.open(SessionID("saved"))
    switch state {
    case "pending":
      model.apply(.question(.recall(id: QuestionID("q"), text: "Answer me", details: nil)))
    case "running": model.apply(.started(TurnID("new")))
    default: model.apply(.connectionInterrupted(message: "Lost connection"))
    }
    #expect(model.canContinue == false)
    await #expect(throws: (any Error).self) { try await model.continueInterrupted() }
    #expect(await backend.posts.isEmpty)
  }

  private func labels(_ root: NSObject, depth: Int = 0) -> [String] {
    guard depth < 12 else { return [] }
    func value(_ selector: String) -> Any? {
      let method = NSSelectorFromString(selector)
      guard root.responds(to: method) else { return nil }
      return root.perform(method)?.takeUnretainedValue()
    }
    let own = ["accessibilityLabel", "accessibilityValue"].compactMap { value($0) as? String }
    let children = ["accessibilityChildrenInNavigationOrder", "accessibilityChildren"]
      .flatMap { value($0) as? [Any] ?? [] }.compactMap { $0 as? NSObject }
    return own + children.flatMap { labels($0, depth: depth + 1) }
  }
}
