import Foundation
import Testing
import WebKit

@testable import WebKitTestSupport

/// The offscreen helpers end every wait: a test can fail, but never hang on WebKit.
/// Never settles. The resolver stays reachable: WebKit rejects a call whose promise can no
/// longer resolve once that resolver is collected.
private let neverSettles = "await new Promise(resolve => { window.keepPending = resolve; });"

@MainActor
struct BoundedWebKitTests {
  @Test(.timeLimit(.minutes(1)))
  func firstSettlementKeepsItsValueAndUnderlyingError() async throws {
    let value = try await waitForWebKit("Immediate answer") { wait in
      wait.settle(.success(WebKitValue(value: 42)))
      wait.settle(.failure(WebKitWaitFailed(description: "Ignored second answer")))
    }
    #expect(value as? Int == 42)

    let underlying = NSError(domain: "BoundedWebKitTests", code: 7)
    let failure = await #expect(throws: NSError.self) {
      _ = try await waitForWebKit("Immediate failure") { wait in
        wait.settle(.failure(underlying))
        wait.settle(.success(WebKitValue(value: "Ignored second answer")))
      }
    }
    #expect(failure === underlying)
  }

  @Test(.timeLimit(.minutes(1)))
  func anAlreadyCancelledWaitRejectsEvenAnImmediateAnswer() async throws {
    // Both creation and cancellation happen on the main actor before the task can run.
    let pending = Task { @MainActor in
      _ = try await waitForWebKit("Already cancelled") { wait in
        wait.settle(.success(WebKitValue(value: 42)))
      }
    }
    pending.cancel()
    await #expect(throws: CancellationError.self) { try await pending.value }
  }

  @Test(.timeLimit(.minutes(1)))
  func javaScriptAdaptersKeepArgumentsWorldsAndTheirDistinctNullResults() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let world = WKContentWorld.world(name: "BoundedWebKitTests")
    let argument = "Quotes \" and a newline\nremain an argument"
    let value = try await page.view.boundedJavaScript(
      "window.boundedWaitArgument = input; return window.boundedWaitArgument;",
      arguments: ["input": argument], in: nil, contentWorld: world
    )
    #expect(value as? String == argument)
    #expect(try await page.view.boundedJavaScript(
      "return window.boundedWaitArgument;", contentWorld: world
    ) as? String == argument)
    #expect(try await page.view.boundedEvaluateJavaScript(
      "typeof window.boundedWaitArgument"
    ) as? String == "undefined")
    #expect(try await page.view.boundedEvaluateJavaScript("6 * 7") as? Int == 42)
    let asyncNull = try await page.view.boundedJavaScript("return null;")
    let evaluatedNull = try await page.view.boundedEvaluateJavaScript("null")
    #expect(asyncNull == nil)
    #expect(evaluatedNull is NSNull)
  }

  @Test(.timeLimit(.minutes(1)))
  func javaScriptAdaptersForwardWebKitErrors() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    // Invalid syntax fails in WebKit, not at the native deadline.
    let called = await #expect(throws: WKError.self) {
      _ = try await page.view.boundedJavaScript("}")
    }
    let evaluated = await #expect(throws: WKError.self) {
      _ = try await page.view.boundedEvaluateJavaScript("}")
    }
    #expect(called?.code == .javaScriptExceptionOccurred)
    #expect(evaluated?.code == .javaScriptExceptionOccurred)
  }

  @Test(.timeLimit(.minutes(1)))
  func aScriptThatNeverFinishesFailsAtItsDeadline() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let limit: Duration = .milliseconds(300)
    let failure = await #expect(throws: WebKitWaitFailed.self) {
      _ = try await page.view.boundedJavaScript(neverSettles, within: limit)
    }
    // The error identifies the native deadline, not a WebKit rejection or cancellation.
    // Wall time also includes time the parallel runner cannot schedule the main actor;
    // it is not a hard real-time guarantee (as with aLoadEndsWhenTheWebContentProcessEnds).
    #expect(failure?.description == "JavaScript did not finish in \(limit)")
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
    // The script answers only when released, so its answer cannot beat the deadline however
    // long the parallel suite keeps the main actor from running the deadline's settle.
    await #expect(throws: WebKitWaitFailed.self) {
      _ = try await page.view.boundedJavaScript(
        "await new Promise(resolve => { window.release = resolve; }); return 1;",
        within: .milliseconds(100)
      )
    }
    // The script's answer arrives after the deadline already settled the wait: it is sent while
    // this release runs, so before this call's own answer.
    _ = try await page.view.boundedJavaScript("window.release();")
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
    let failure = await #expect(throws: WebKitWaitFailed.self) { try await page.load() }
    #expect(issued)
    // The error names the settle: termination, not the deadline. A wait settles exactly once
    // and the deadline's error says "did not finish", so this alone shows the deadline did not
    // end the load. An elapsed-time bound measured only how long the parallel suite kept the
    // main actor busy before this test resumed, and failed at 8 s under load.
    #expect(failure?.description == OffscreenWebPage.processEnded)
  }
}
