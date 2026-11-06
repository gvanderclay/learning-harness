import Foundation
import SwiftUI
import Testing
import WebKit

@testable import Questions

@MainActor
private final class TestPage: NSObject, WKNavigationDelegate {
  let view: WKWebView
  private var loaded: CheckedContinuation<Void, any Error>?

  override init() {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    view = WKWebView(
      frame: .init(x: 0, y: 0, width: 600, height: 800), configuration: configuration)
    super.init()
    view.navigationDelegate = self
  }

  func load() async throws {
    try await withCheckedThrowingContinuation { continuation in
      loaded = continuation
      view.loadFileURL(
        LessonCoordinator.document, allowingReadAccessTo: LessonCoordinator.directory)
    }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    loaded?.resume()
    loaded = nil
  }

  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: any Error
  ) {
    loaded?.resume(throwing: error)
    loaded = nil
  }
}

@MainActor
struct LessonContentTests {
  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func conversationDiagramsRenderLocallyWithReadableFailure(dark: Bool) async throws {
    let page = TestPage()
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.callAsyncJavaScript(
      #"""
      const section = (id, text) => ({
        id, expanded: false, blocks: [{kind: 'markdown', text, children: []}]
      });
      window.renderLesson('```mermaid\nflowchart LR\n A --> B\n```');
      const fragmentDidNotLoad = !window.mermaid;
      window.renderConversation([
        section('good', '```mermaid\nsequenceDiagram\n Client->>Cache: Read\n```'),
        section('bad', '```mermaid\nnot a diagram\n```'),
        section('links', '```mermaid\nflowchart LR\n A --> B\n click A "https://example.invalid"\n```')
      ], 'g', 1);
      const originalBadSource = document.querySelectorAll('.diagram code')[1].textContent;
      await window.renderConversationDiagrams();
      const nodes = document.querySelectorAll('.diagram');
      return {
        fragmentDidNotLoad,
        good: nodes[0].dataset.diagramState === 'rendered' && !!nodes[0].querySelector('svg'),
        fallback: nodes[1].dataset.diagramState === 'fallback' &&
          nodes[1].querySelector('code').textContent === originalBadSource,
        linksRendered: nodes[2].dataset.diagramState === 'rendered',
        inert: !document.querySelector('#content a[href], #content [onclick], #content img, #content image'),
        local: performance.getEntriesByType('resource').every(r => r.name.startsWith('file:')),
        dark: matchMedia('(prefers-color-scheme: dark)').matches,
        height: window.measureConversation().height
      };
      """#, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    for flag in ["fragmentDidNotLoad", "good", "fallback", "linksRendered", "inert", "local"] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
    #expect(values["dark"] as? Bool == dark)
    #expect((values["height"] as? Double ?? 0) > 0)
  }

  /// Mirrors the source the Session target generates for a learning map (a test in
  /// SessionTests pins the same string), so a Mermaid change that rejects its class
  /// definition or entity escapes fails here rather than only in the running app.
  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func learningMapSourceRendersWithCurrentNodeEmphasis(dark: Bool) async throws {
    let page = TestPage()
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.callAsyncJavaScript(
      #"""
      const source = [
        'graph TD',
        '  n0["Load"]',
        '  n1["Reserved #quot;word#quot; #lt;b#gt; C#35;"]',
        '  n0 --> n1',
        '  classDef current stroke-width:4px,font-weight:bold',
        '  class n1 current'
      ].join('\n');
      window.renderConversation([{id: 'map', expanded: false, blocks: [
        {kind: 'markdown', text: '```mermaid\n' + source + '\n```', children: []}
      ]}], 'g', 1);
      await window.renderConversationDiagrams();
      const figure = document.querySelector('.diagram');
      const current = figure.querySelectorAll('.current');
      return {
        rendered: figure.dataset.diagramState === 'rendered' && !!figure.querySelector('svg'),
        emphasised: current.length === 1,
        label: figure.textContent.includes('Reserved "word" <b> C#'),
        nodes: figure.querySelectorAll('.node').length
      };
      """#, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    for flag in ["rendered", "emphasised", "label"] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
    #expect(values["nodes"] as? Int == 2)
  }

  @Test(.timeLimit(.minutes(1)))
  func diagramRedrawsOnSamePageAppearanceChange() async throws {
    let page = TestPage()
    page.view.appearance = NSAppearance(named: .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let first = try await page.view.callAsyncJavaScript(
      #"""
      window.renderConversation([{id:'a', expanded:false, blocks:[
        {kind:'markdown', text:'```mermaid\nflowchart LR\n A --> B\n```', children:[]}
      ]}], 'g', 1);
      await window.renderConversationDiagrams();
      window.firstDiagram = document.querySelector('.diagram svg');
      return window.firstDiagram?.outerHTML;
      """#, arguments: [:], in: nil, contentWorld: .page)
    let light = try #require(first as? String)
    page.view.appearance = NSAppearance(named: .darkAqua)
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: .seconds(8))
    var changed = false
    while clock.now < deadline {
      changed = try await page.view.callAsyncJavaScript(
        """
        await window.renderConversationDiagrams();
        return matchMedia('(prefers-color-scheme: dark)').matches &&
          document.querySelector('.diagram svg') !== window.firstDiagram;
        """, arguments: [:], in: nil, contentWorld: .page) as? Bool == true
      if changed { break }
      try await Task.sleep(for: .milliseconds(20))
    }
    #expect(changed)
    let dark = try await page.view.evaluateJavaScript(
      "document.querySelector('.diagram svg')?.outerHTML") as? String
    #expect(dark != light)
  }

  @Test(.timeLimit(.minutes(1)))
  func diagramCompletionDiscardsReplacedSectionsAndCoalescesSnapshots() async throws {
    let page = TestPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.callAsyncJavaScript(
      #"""
      const section = text => ({
        id: 'a', expanded: false,
        blocks: [{kind: 'markdown', text: '```mermaid\n' + text + '\n```', children: []}]
      });
      window.renderConversation([section('flowchart LR\n A --> B')], 'g', 1);
      await window.renderConversationDiagrams();
      let release, entered;
      const started = new Promise(resolve => { entered = resolve; });
      const blocked = new Promise(resolve => { release = resolve; });
      const calls = [];
      window.mermaid.render = async (id, source) => {
        source = source.trim();
        calls.push(source);
        if (source === 'old') { entered(); await blocked; }
        return {svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>' + source + '</text></svg>'};
      };
      window.renderConversation([section('old')], 'g', 2);
      await started;
      const detached = document.querySelector('.diagram');
      for (let revision = 3; revision < 30; revision += 1) {
        window.renderConversation([section('obsolete-' + revision)], 'g', revision);
      }
      window.renderConversation([section('latest')], 'new-session', 0);
      release();
      await window.renderConversationDiagrams();
      return {
        calls,
        detached: !detached.isConnected && !detached.querySelector('svg'),
        latest: document.querySelector('.diagram svg text')?.textContent === 'latest',
        generation: window.measureConversation().generation,
        count: document.querySelectorAll('.diagram').length
      };
      """#, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["calls"] as? [String] == ["old", "latest"])
    #expect(values["detached"] as? Bool == true)
    #expect(values["latest"] as? Bool == true)
    #expect(values["generation"] as? String == "new-session")
    #expect(values["count"] as? Int == 1)
  }

  @Test(.timeLimit(.minutes(1)))
  func currencyAndMalformedMathStayReadableThroughTheTokenizer() async throws {
    let page = TestPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.callAsyncJavaScript(
      #"""
      window.renderLesson('Costs $5 per month or $50. Then $x$ and $x^2$. Unclosed $oops.');
      const content = document.querySelector('#content');
      const currency = content.textContent.includes('Costs $5 per month or $50.');
      const math = content.querySelectorAll('.katex').length;
      const unclosed = content.textContent.includes('$oops');
      window.renderLesson('$\\unknowncommand{x}$');
      const malformed = content.textContent.includes('unknowncommand');
      window.renderLesson('| Whole word | Value |\n| --- | --- |\n| supercalifragilisticexpialidocious | 1 |\n\n> Quote');
      return {
        currency, math, unclosed, malformed,
        wholeWords: getComputedStyle(content.querySelector('td')).overflowWrap === 'normal',
        sideways: getComputedStyle(content.querySelector('table')).overflowX === 'auto',
        quote: parseFloat(getComputedStyle(content.querySelector('blockquote')).borderLeftWidth) > 0,
        root: getComputedStyle(document.documentElement).overflowX === 'hidden'
      };
      """#, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    for flag in ["currency", "unclosed", "malformed", "wholeWords", "sideways", "quote", "root"] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
    #expect(values["math"] as? Int == 2)
  }
  @Test(.timeLimit(.minutes(1)))
  func conversationUpdatesKeepUnchangedNodesAndRejectOldRevisions() async throws {
    let page = TestPage()
    try await page.load()
    let result = try await page.view.callAsyncJavaScript(
      """
      const section = (id, text, expanded = false) => ({
        id, expanded, blocks: [
          {kind: 'label', text: '<script>unsafe</script>', children: []},
          {kind: 'markdown', text, children: []},
          {kind: 'disclosure', text: 'Why', children: [{kind: 'markdown', text: 'Because', children: []}]}
        ]
      });
      window.renderConversation([section('a', '**Alpha**'), section('b', 'Beta')], 'g', 1);
      const a = document.querySelector('section');
      const details = a.querySelector('details');
      const unchanged = a.querySelector('strong');
      window.renderConversation([section('a', '**Alpha**', true), section('b', 'Changed')], 'g', 2);
      const preserved = a === document.querySelector('section') &&
        unchanged === a.querySelector('strong') && details === a.querySelector('details');
      window.renderConversation([section('a', 'obsolete')], 'g', 1);
      const staleIgnored = a.querySelector('strong')?.textContent === 'Alpha';
      const open = details.open;
      const safe = !document.querySelector('#content script') &&
        a.querySelector('.lesson-label').textContent === '<script>unsafe</script>';
      window.renderConversation([section('b', 'Changed'), section('a', '**Alpha**', true)], 'g', 3);
      const reordered = document.querySelectorAll('section')[1] === a;
      window.renderConversation([section('a', '**Alpha**', true)], 'g', 4);
      const removed = document.querySelectorAll('section').length === 1;
      const height = window.measureConversation().height;
      window.renderConversation([], 'new-session', 0);
      return {preserved, staleIgnored, open, safe, reordered, removed, height,
        empty: document.querySelector('#content').children.length === 0,
        generation: window.measureConversation().generation};
      """, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    for flag in ["preserved", "staleIgnored", "open", "safe", "reordered", "removed", "empty"] {
      #expect(values[flag] as? Bool == true)
    }
    #expect((values["height"] as? Double ?? 0) > 0)
    #expect(values["generation"] as? String == "new-session")
    page.view.stopLoading()
  }

  @Test(.timeLimit(.minutes(1)))
  func conversationGeometryTracksUnchangedBlocksAcrossGrowthAndAsyncResize() async throws {
    let page = TestPage()
    try await page.load()
    let result = try await page.view.callAsyncJavaScript(
      """
      const section = (id, text) => ({
        id, expanded: false, blocks: [{kind: 'markdown', text, children: []}]
      });
      window.renderConversation([section('above', 'Short'), section('reading', 'Keep this paragraph')], 'g', 1);
      await document.fonts.ready;
      const paragraph = document.querySelectorAll('section')[1].querySelector('p');
      const first = window.measureConversation();
      const beforeTop = paragraph.getBoundingClientRect().top;
      const before = first.anchors.find(a => Math.abs(a.top - beforeTop) < 0.01 && a.height === paragraph.getBoundingClientRect().height);
      window.renderConversation([section('above', 'Line<br>'), section('reading', 'Keep this paragraph')], 'g', 2);
      const above = document.querySelector('section');
      above.style.height = '300px';
      await Promise.resolve();
      const second = window.measureConversation();
      const after = second.anchors.find(a => a.id === before.id);
      const preserved = paragraph === document.querySelectorAll('section')[1].querySelector('p');
      above.style.height = '500px'; // Simulates a late font/diagram layout change.
      await Promise.resolve();
      const third = window.measureConversation();
      const late = third.anchors.find(a => a.id === before.id);
      window.renderConversation([section('new', 'New session')], 'next', 0);
      const reset = window.measureConversation();
      return {
        preserved,
        grew: after.top > before.top,
        lateDelta: late.top - after.top,
        ordered: first.measurement < second.measurement && second.measurement < third.measurement,
        finite: third.anchors.every(a => Number.isFinite(a.top) && a.height > 0),
        unique: new Set(third.anchors.map(a => a.id)).size === third.anchors.length,
        reset: !reset.anchors.some(a => a.id === before.id)
      };
      """, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    for flag in ["preserved", "grew", "ordered", "finite", "unique", "reset"] {
      #expect(values[flag] as? Bool == true)
    }
    #expect(values["lateDelta"] as? Double == 200)
    page.view.stopLoading()
  }

  @Test(.timeLimit(.minutes(1)))
  func disclosureToggleSurvivesUnrelatedSnapshotBeforeNativeAcknowledgment() async throws {
    let page = TestPage()
    try await page.load()
    let result = try await page.view.callAsyncJavaScript(
      """
      const section = (expanded) => ({
        id: 'answer', expanded, blocks: [
          {kind: 'disclosure', text: 'Why', children: [{kind: 'markdown', text: 'Explanation', children: []}]}
        ]
      });
      window.renderConversation([section(false)], 'g', 1);
      const details = document.querySelector('details');
      details.open = true; // User opens it before native state is updated.
      window.renderConversation([section(false), {id: 'progress', expanded: false, blocks: []}], 'g', 2);
      const keptOpen = details.open;
      window.renderConversation([section(true)], 'g', 3); // Native acknowledgment.
      details.open = false; // User closes it while another snapshot is in flight.
      window.renderConversation([section(true)], 'g', 4);
      const keptClosed = !details.open;
      window.renderConversation([section(false)], 'g', 5);
      return keptOpen && keptClosed && !details.open;
      """, arguments: [:], in: nil, contentWorld: .page)
    #expect(result as? Bool == true)
    page.view.stopLoading()
  }

  @Test(.timeLimit(.minutes(1)))
  func conversationCoordinatorUpdatesWithoutNavigationAndTeardownIgnoresCallbacks() async throws {
    let coordinator = ConversationCoordinator()
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.userContentController.add(coordinator, name: "conversationHeight")
    configuration.userContentController.add(coordinator, name: "conversationDisclosure")
    let view = WKWebView(
      frame: .init(x: 0, y: 0, width: 600, height: 400),
      configuration: configuration)
    view.navigationDelegate = coordinator
    var height: CGFloat = 0
    var failure: String?
    var expanded = false
    func update(_ text: String) {
      coordinator.update(
        sections: [.init(id: "a", blocks: [.init(.markdown, text),
                                           .init(
                                             .disclosure,
                                             "Why",
                                             children: [.init(.markdown, "Explanation")])])],
        height: Binding(get: { height }, set: { height = $0 }),
        failure: Binding(get: { failure }, set: { failure = $0 }), retry: 0,
        disclosureChanged: { _, value in expanded = value }, view: view)
    }
    func waitFor(_ text: String) async throws {
      let clock = ContinuousClock()
      let deadline = clock.now.advanced(by: .seconds(8))
      while clock.now < deadline {
        let found = try? await view.evaluateJavaScript(
          "document.querySelector('.lesson-markdown')?.textContent.trim()") as? String
        if found == text, height > 0 { return }
        try await Task.sleep(for: .milliseconds(20))
      }
      Issue.record("Document did not settle on expected content")
    }
    defer {
      coordinator.cancel()
      view.stopLoading()
      view.navigationDelegate = nil
      configuration.userContentController.removeScriptMessageHandler(forName: "conversationHeight")
      configuration.userContentController
        .removeScriptMessageHandler(forName: "conversationDisclosure")
    }
    update("First")
    view.loadFileURL(LessonCoordinator.document, allowingReadAccessTo: LessonCoordinator.directory)
    try await waitFor("First")
    _ = try await view.evaluateJavaScript("window.keptPage = 123")
    update("Intermediate")
    update("Latest")
    try await waitFor("Latest")
    #expect(failure == nil)
    #expect(try await view.evaluateJavaScript("window.keptPage") as? Int == 123)
    _ = try await view.callAsyncJavaScript(
      """
      const measurement = window.measureConversation();
      window.webkit.messageHandlers.conversationHeight.postMessage({...measurement, revision: measurement.revision - 1, height: 99999});
      window.webkit.messageHandlers.conversationHeight.postMessage({...measurement, measurement: -1, height: 99999});
      window.webkit.messageHandlers.conversationHeight.postMessage({...measurement, measurement: 999999, height: 99999, anchors: [{id: 'bad', top: 0, height: -1}]});
      window.webkit.messageHandlers.conversationDisclosure.postMessage({...measurement, revision: measurement.revision - 1, id: 'a', expanded: true});
      """, arguments: [:], in: nil, contentWorld: .page)
    #expect(height < 99999)
    #expect(expanded)
    coordinator.cancel()
    expanded = false
    _ = try await view.callAsyncJavaScript(
      """
      const measurement = window.measureConversation();
      window.webkit.messageHandlers.conversationDisclosure.postMessage({...measurement, id: 'a', expanded: true});
      """, arguments: [:], in: nil, contentWorld: .page)
    #expect(expanded == false)
  }

  @Test(
    .timeLimit(.minutes(1)),
    arguments: ["Many requests", "One request", "A label with $N$ requests"]
  )
  func richLabelHeightHasNoExtraBottomPadding(text: String) async throws {
    let page = TestPage()
    try await page.load()
    let result = try await page.view.callAsyncJavaScript(
      """
      window.renderLesson(text);
      await document.fonts.ready;
      const content = document.getElementById('content');
      const bounds = content.getBoundingClientRect();
      const paragraph = content.querySelector('p').getBoundingClientRect();
      return {
        reported: window.measureLesson(),
        actual: Math.ceil(bounds.height),
        fontSize: parseFloat(getComputedStyle(content).fontSize),
        lineHeight: parseFloat(getComputedStyle(content).lineHeight),
        top: paragraph.top - bounds.top,
        bottom: bounds.bottom - paragraph.bottom
      };
      """, arguments: ["text": text], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["reported"] as? Double == values["actual"] as? Double)
    #expect(values["fontSize"] as? Double == 16)
    #expect(values["lineHeight"] as? Double == 24)
    #expect(values["top"] as? Double == 0)
    #expect(values["bottom"] as? Double == 0)
    page.view.stopLoading()
  }

  @Test func navigationAllowsOnlyTheExactBundledDocument() throws {
    let reconstructed = try #require(URL(string: LessonCoordinator.document.absoluteString))
    #expect(LessonCoordinator.allowsNavigation(to: reconstructed, type: .other))
    #expect(LessonCoordinator.allowsNavigation(to: reconstructed, type: .linkActivated) == false)
    let blocked = [
      "https://example.invalid/index.html",
      LessonCoordinator.directory.appendingPathComponent("renderer.js").absoluteString,
      LessonCoordinator.document.absoluteString + "?other",
      LessonCoordinator.document.absoluteString + "#fragment",
    ]
    for address in blocked {
      #expect(LessonCoordinator.allowsNavigation(to: URL(string: address), type: .other) == false)
    }
    #expect(LessonCoordinator.allowsNavigation(to: nil, type: .other) == false)
  }

  @Test(.timeLimit(.minutes(1)))
  func productionCoordinatorLoadsAndRendersBundledDocument() async throws {
    let coordinator = LessonCoordinator()
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.userContentController.add(coordinator, name: "lessonHeight")
    let view = WKWebView(
      frame: .init(x: 0, y: 0, width: 600, height: 200), configuration: configuration)
    view.navigationDelegate = coordinator
    var height: CGFloat = 40
    coordinator.update(
      markdown: "# Production renderer", height: Binding(get: { height }, set: { height = $0 }),
      view: view)
    defer {
      coordinator.cancel()
      view.stopLoading()
      view.navigationDelegate = nil
      configuration.userContentController.removeScriptMessageHandler(forName: "lessonHeight")
    }
    view.loadFileURL(LessonCoordinator.document, allowingReadAccessTo: LessonCoordinator.directory)
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: .seconds(5))
    var text: String?
    while clock.now < deadline {
      text = try? await view.evaluateJavaScript(
        "document.getElementById('content')?.textContent.trim()") as? String
      if text == "Production renderer", height > 40 { break }
      try await Task.sleep(for: .milliseconds(20))
    }
    #expect(text == "Production renderer")
    #expect(height > 40)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func lessonHasOpaqueContrastingCanvas(dark: Bool) async throws {
    let page = TestPage()
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    page.view.underPageBackgroundColor = .textBackgroundColor
    try await page.load()
    let result = try await page.view.callAsyncJavaScript(
      """
      window.renderLesson('Readable lesson');
      const style = getComputedStyle(document.documentElement);
      const channels = color => color.match(/[\\d.]+/g).map(Number);
      const background = channels(style.backgroundColor);
      const foreground = channels(style.color);
      const luminance = rgb => rgb.slice(0, 3).map(c => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const bg = luminance(background), fg = luminance(foreground);
      return {
        opaque: background.length === 3 || background[3] === 1,
        contrast: (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05),
        dark: matchMedia('(prefers-color-scheme: dark)').matches,
        text: document.getElementById('content').textContent.trim()
      };
      """, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["opaque"] as? Bool == true)
    #expect((values["contrast"] as? Double ?? 0) >= 4.5)
    #expect(values["dark"] as? Bool == dark)
    #expect(values["text"] as? String == "Readable lesson")
    page.view.stopLoading()
  }

  @Test(.timeLimit(.minutes(1)))
  func localWebKitRendersMarkdownAndMathWithoutLoadingUntrustedContent() async throws {
    let page = TestPage()
    try await page.load()
    let source = #"""
    # Heading
    **Bold** and $x^2$.

    $$\frac{1}{2}$$

    \(N + 1\)

    [bad](javascript:alert(1))
    ![remote](https://example.invalid/image.png)
    <script>window.pwned = true</script>
    <iframe src="https://example.invalid"></iframe>
    $\href{javascript:alert(1)}{bad}$
    $\includegraphics{https://example.invalid/leak}$
    """#
    let result = try await page.view.callAsyncJavaScript(
      """
      window.renderLesson(text);
      await document.fonts.ready;
      const content = document.getElementById('content');
      return {
        heading: content.querySelector('h1')?.textContent,
        bold: content.querySelector('strong')?.textContent,
        math: content.querySelectorAll('.katex').length,
        unsafe: content.querySelectorAll('script,iframe,img,a,style,link').length,
        pwned: window.pwned === true,
        local: performance.getEntriesByType('resource').every(r => r.name.startsWith('file:')),
        font: document.fonts.check('12px KaTeX_Main')
      };
      """, arguments: ["text": source], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["heading"] as? String == "Heading")
    #expect(values["bold"] as? String == "Bold")
    #expect((values["math"] as? Int ?? 0) >= 3)
    #expect(values["unsafe"] as? Int == 0)
    #expect(values["pwned"] as? Bool == false)
    #expect(values["local"] as? Bool == true)
    #expect(values["font"] as? Bool == true)
    page.view.stopLoading()
  }
}
