import SwiftUI
import Testing
import WebKit

@testable import Questions
@testable import WebKitTestSupport

@Suite(.serialized)
@MainActor
struct ConversationHandoffTests {
  @Test(.timeLimit(.minutes(1)))
  func handoffKeepsDisclosureAnchorFromTheWithheldMeasurement() async throws {
    let coordinator = ConversationCoordinator()
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.userContentController.add(coordinator, name: "conversationHeight")
    let view = WKWebView(frame: .init(x: 0, y: 0, width: 600, height: 400),
                         configuration: configuration)
    view.navigationDelegate = coordinator
    defer {
      coordinator.cancel()
      view.stopLoading()
      configuration.userContentController.removeScriptMessageHandler(forName: "conversationHeight")
    }
    let intro = LessonSection(id: "intro", blocks: [.init(.markdown, "Start")])
    let review = LessonSection(id: "review",
                               blocks: [.init(.review, "Probe",
                                              children: [.init(.markdown, "Answered")])])
    var height: CGFloat = 0
    var failure: String?
    var layout: ConversationLayout?
    var awaiting: WebKitWait?
    func update(_ sections: [LessonSection], handoff: String? = nil) {
      coordinator.update(sections: sections,
                         height: Binding(get: { height }, set: { height = $0 }),
                         failure: Binding(get: { failure }, set: { failure = $0 }), retry: 0,
                         handoffSection: handoff,
                         handoffReady: { _ in awaiting?.settle(.success(WebKitValue(value: nil))) },
                         disclosureChanged: { _, _ in },
                         layoutChanged: {
                           layout = $0
                           if handoff == nil { awaiting?.settle(.success(WebKitValue(value: nil))) }
                         }, view: view)
    }
    _ = try await waitForWebKit("Initial document") { wait in
      awaiting = wait
      update([intro])
      view.loadFileURL(LessonCoordinator.document,
                       allowingReadAccessTo: LessonCoordinator.directory)
    }
    _ = try await view.boundedEvaluateJavaScript("""
    window.handoffKeep = window.measureConversation().anchors[0].id;
    const render = window.renderConversation;
    window.renderConversation = (...args) => {
      render(...args);
      window.webkit.messageHandlers.conversationHeight.postMessage({
        ...window.measureConversation(), keep:window.handoffKeep
      });
    };
    null;
    """)
    _ = try await waitForWebKit("Measured review handoff") { wait in
      awaiting = wait
      update([intro, review], handoff: "review")
    }
    let expected = try await view.boundedEvaluateJavaScript("window.handoffKeep") as? String
    #expect(layout?.keep == expected)
    #expect(failure == nil)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func reviewSpendsItsFadeOnlyAfterNativeHandoff(reduced: Bool) async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run("""
    window.matchMedia = () => ({matches: \(reduced ? "false" : "true"), addEventListener() {}});
    Object.defineProperty(document, 'visibilityState', {get: () => 'visible'});
    const intro = {id: 'intro', blocks: [{kind:'markdown', text:'Start'}]};
    const review = {id: 'review', blocks: [{kind:'review', text:'Probe', children:[{kind:'markdown', text:'Answered'}]}]};
    window.renderConversation([intro], 'g', 1);
    window.renderConversation([intro, review], 'g', 2, 'review');
    const node = document.querySelectorAll('section')[1];
    const heldHeight = window.measureConversation().height;
    const held = getComputedStyle(node).visibility === 'hidden' && !node.classList.contains('entering');
    window.renderConversation([intro, review], 'g', 3);
    const released = getComputedStyle(node).visibility === 'visible';
    const fading = node.classList.contains('entering');
    const unchanged = window.measureConversation().height === heldHeight;
    node.dispatchEvent(new AnimationEvent('animationend'));
    window.renderConversation([intro, review], 'g', 4);
    return {held, released, fading, unchanged, replayed:node.classList.contains('entering')};
    """)
    #expect(values["held"] as? Bool == true)
    #expect(values["released"] as? Bool == true)
    #expect(values["unchanged"] as? Bool == true)
    #expect(values["fading"] as? Bool == !reduced)
    #expect(values["replayed"] as? Bool == false)
  }
}
