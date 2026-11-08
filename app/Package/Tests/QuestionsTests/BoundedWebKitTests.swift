import Foundation
import Testing
import WebKit

/// The offscreen helpers end every wait: a test can fail, but never hang on WebKit.
/// Never settles. The resolver stays reachable: WebKit rejects a call whose promise can no
/// longer resolve once that resolver is collected.
private let neverSettles = "await new Promise(resolve => { window.keepPending = resolve; });"

@MainActor
struct BoundedWebKitTests {
  @Test(.timeLimit(.minutes(1)))
  func aScriptThatNeverFinishesFailsAtItsDeadline() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let started = ContinuousClock.now
    await #expect(throws: WebKitWaitFailed.self) {
      _ = try await page.view.boundedJavaScript(
        neverSettles, within: .milliseconds(300)
      )
    }
    #expect(ContinuousClock.now - started < .seconds(5))
  }

  @Test(.timeLimit(.minutes(1)))
  func cancellingATestEndsAPendingScript() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let pending = Task { @MainActor in
      _ = try await page.view.boundedJavaScript(neverSettles)
    }
    try await Task.sleep(for: .milliseconds(100))
    pending.cancel()
    await #expect(throws: CancellationError.self) { try await pending.value }
  }

  /// A late answer after the deadline is ignored rather than resuming twice.
  @Test(.timeLimit(.minutes(1)))
  func aLateAnswerAfterTheDeadlineIsIgnored() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    await #expect(throws: WebKitWaitFailed.self) {
      _ = try await page.view.boundedJavaScript(
        "await new Promise(resolve => setTimeout(resolve, 1500)); return 1;",
        within: .milliseconds(100)
      )
    }
    // The script's answer arrives after the deadline already settled the wait.
    _ = try await page.view.boundedJavaScript(
      "await new Promise(resolve => setTimeout(resolve, 2000));"
    )
    #expect(try await page.view.boundedJavaScript("return 2;") as? Int == 2)
  }

  /// Termination settles a load already in flight, not the 20 s deadline.
  @Test(.timeLimit(.minutes(1)))
  func aLoadEndsWhenTheWebContentProcessEnds() async throws {
    let page = OffscreenWebPage()
    defer { page.view.stopLoading() }
    var issued = false
    page.loadIssued = { [weak page] in
      issued = true
      guard let page else { return }
      page.webViewWebContentProcessDidTerminate(page.view)
    }
    let started = ContinuousClock.now
    let failure = await #expect(throws: WebKitWaitFailed.self) { try await page.load() }
    #expect(issued)
    // The error names the settle: termination, not the deadline. Timing would be flaky
    // under load; the bound is only a backstop well under the 20 s deadline.
    #expect(failure?.description == OffscreenWebPage.processEnded)
    #expect(ContinuousClock.now - started < .seconds(8))
  }
}
