import Foundation
import Testing
import WebKit

@testable import Questions

@MainActor
private final class StreamingPage: NSObject, WKNavigationDelegate {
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

  func run(_ script: String) async throws -> [String: Any] {
    let result = try await view.callAsyncJavaScript(
      script, arguments: [:], in: nil, contentWorld: .page)
    return try #require(result as? [String: Any])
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

/// Shared page helpers: a section builder and a check that no Mermaid source is
/// laid out where the reader can see it.
private let helpers = #"""
const section = (id, text, streaming = false) => ({
  id, streaming, expanded: false, blocks: [
    {kind: 'label', text: 'Tutor', children: []},
    {kind: 'markdown', text, children: []}
  ]
});
const sourceVisible = marker => [...document.querySelectorAll('#content pre')]
  .some(pre => pre.getClientRects().length > 0 && pre.textContent.includes(marker));
const fence = body => '\x60\x60\x60mermaid\n' + body + '\n\x60\x60\x60';
let gate = null;
const calls = [];
const instrument = () => {
  const real = window.mermaid.render.bind(window.mermaid);
  window.mermaid.render = async (id, source) => {
    calls.push(source.trim());
    if (gate) {
      const current = gate;
      current.enter(source.trim());
      await current.promise;
    }
    return real(id, source);
  };
};
// A held render resolves started when Mermaid's render has been entered.
const hold = () => {
  let release, enter;
  const promise = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { enter = resolve; });
  gate = {promise, started, enter, release: () => { gate = null; release(); }};
  return gate;
};
"""#

@MainActor
struct StreamingRenderingTests {
  @Test(.timeLimit(.minutes(1)))
  func longStreamedReplyKeepsCompletedBlocksAndDiagramWithoutSourceFlash() async throws {
    let page = StreamingPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      helpers + #"""
      const intro = Array.from({length: 12}, (_, i) =>
        'Paragraph ' + i + ' explains caching with **detail** and $x_' + i + '$.').join('\n\n');
      const diagram = fence('flowchart LR\n  Client --> Cache\n  Cache --> Database');
      const after = Array.from({length: 8}, (_, i) =>
        'After ' + i + ': more prose follows the diagram.').join('\n\n');
      const full = intro + '\n\n' + diagram + '\n\n' + after;
      const fenceEnd = (intro + '\n\n' + diagram).length;
      let revision = 0;
      const render = (text, streaming, id = 'reply') => {
        revision += 1;
        window.renderConversation([section(id, text, streaming)], 'g', revision);
      };
      const content = document.querySelector('#content');
      const anchorOf = node => {
        const origin = content.getBoundingClientRect().top;
        const rect = node.getBoundingClientRect();
        return window.measureConversation().anchors.find(a =>
          Math.abs(a.top - (rect.top - origin)) < 0.01 && Math.abs(a.height - rect.height) < 0.01)?.id;
      };
      const stable = full.indexOf('Paragraph 1') + 1;
      let first = null, anchor = null;
      let flashes = 0, loadedEarly = false, incomplete = 0, recreated = 0, anchorMoved = 0;
      for (let end = 7; end < fenceEnd; end += 7) {
        render(full.slice(0, end), true);
        await window.renderConversationDiagrams();
        if (sourceVisible('Client --> Cache')) { flashes += 1; }
        if (window.mermaid) { loadedEarly = true; }
        const figure = document.querySelector('.diagram');
        if (figure?.dataset.diagramState === 'incomplete' &&
            figure.querySelector('.diagram-status').getClientRects().length > 0) {
          incomplete += 1;
        }
        const paragraph = document.querySelector('.lesson-markdown p');
        if (!first && end > stable) {
          first = paragraph;
          anchor = anchorOf(first);
          getSelection().selectAllChildren(first);
        } else if (first) {
          if (paragraph !== first) { recreated += 1; }
          if (anchorOf(first) !== anchor) { anchorMoved += 1; }
        }
      }
      render(full.slice(0, fenceEnd), true);
      const closedState = document.querySelector('.diagram').dataset.diagramState;
      await window.renderConversationDiagrams();
      const slot = document.querySelector('.diagram-slot');
      const svg = slot.querySelector('svg');
      instrument();
      let svgReplaced = 0;
      for (let end = fenceEnd + 5; end <= full.length + 4; end += 5) {
        render(full.slice(0, Math.min(end, full.length)), true);
        await window.renderConversationDiagrams();
        if (sourceVisible('Client --> Cache')) { flashes += 1; }
        if (document.querySelector('.diagram svg') !== svg ||
            document.querySelector('.diagram-slot') !== slot) {
          svgReplaced += 1;
        }
        if (document.querySelector('.lesson-markdown p') !== first) { recreated += 1; }
      }
      render(full, false); // Finalized under the same section identity.
      await window.renderConversationDiagrams();
      const finalized = document.querySelector('.diagram svg') === svg &&
        document.querySelector('.lesson-markdown p') === first;
      const selection = getSelection();
      const selectionKept = selection.rangeCount === 1 && first.isConnected &&
        first.contains(selection.anchorNode) && selection.toString().includes('Paragraph 0');
      // A changed identity still finds the diagram in the cache: no pending flash.
      revision += 1;
      window.renderConversation([section('saved:reply', full), section('copy', full)], 'g', revision);
      const cachedStates = [...document.querySelectorAll('.diagram')].map(f => f.dataset.diagramState);
      await window.renderConversationDiagrams();
      const svgs = [...document.querySelectorAll('#content .diagram svg')];
      const ids = [...document.querySelectorAll('#content [id]')].map(node => node.id);
      // Every local reference must resolve inside its own copy.
      const references = svgs.flatMap(svg => [svg, ...svg.querySelectorAll('*')].flatMap(node =>
        [...node.attributes].flatMap(attribute => {
          if (attribute.name === 'aria-labelledby' || attribute.name === 'aria-describedby') {
            return attribute.value.split(/\s+/).filter(Boolean).map(id => [svg, id]);
          }
          return [...attribute.value.matchAll(/url\(\s*['"]?#([^'")\s]+)/g)].map(m => [svg, m[1]]);
        })));
      const resolved = references.every(([svg, id]) =>
        [...svg.querySelectorAll('[id]')].concat([svg]).some(node => node.id === id));
      const styled = svgs.every(svg => [...svg.querySelectorAll('style')]
        .every(style => !style.textContent.includes('#') || style.textContent.includes('#' + svg.id)));
      return {
        flashes, loadedEarly, incomplete, recreated, anchorMoved, closedState, svgReplaced,
        finalized, selectionKept, cachedStates, calls: calls.length,
        uniqueIDs: svgs.length === 2 && svgs.every(svg => svg.id) &&
          new Set(ids).size === ids.length,
        idsPerCopy: svgs.map(svg => svg.querySelectorAll('[id]').length),
        references: references.length, resolved, styled,
        rendered: !!svg && slot.querySelector('.diagram').dataset.diagramState === 'rendered'
      };
      """#)
    #expect(values["flashes"] as? Int == 0)
    #expect(values["loadedEarly"] as? Bool == false)
    #expect((values["incomplete"] as? Int ?? 0) > 0)
    #expect(values["recreated"] as? Int == 0)
    #expect(values["anchorMoved"] as? Int == 0)
    #expect(values["closedState"] as? String == "pending")
    #expect(values["svgReplaced"] as? Int == 0)
    #expect(values["calls"] as? Int == 0)
    #expect(values["cachedStates"] as? [String] == ["rendered", "rendered"])
    // Mermaid markers are referenced through url(#…); the rename must keep them working.
    #expect((values["references"] as? Int ?? 0) > 0)
    let perCopy = values["idsPerCopy"] as? [Int] ?? []
    #expect(perCopy.count == 2 && perCopy[0] == perCopy[1] && perCopy[0] > 0)
    for flag in ["finalized", "selectionKept", "uniqueIDs", "resolved", "styled", "rendered"] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
  }

  @Test(.timeLimit(.minutes(1)))
  func nestedUnclosedFencesFinalizeUnderTheirOriginalIdentity() async throws {
    let page = StreamingPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      helpers + #"""
      const quoted = '> \x60\x60\x60mermaid\n> flowchart LR\n> A --> B';
      const listed = '- \x60\x60\x60mermaid\n  not a diagram';
      window.renderConversation([
        section('saved:quote', quoted, true), section('saved:list', listed, true)
      ], 'g', 1);
      await window.renderConversationDiagrams();
      const waiting = [...document.querySelectorAll('.diagram')].every(f =>
        f.dataset.diagramState === 'incomplete' && !f.querySelector('svg'));
      const unparsed = !window.mermaid;
      const hidden = !sourceVisible('A --> B') && !sourceVisible('not a diagram');
      window.renderConversation([
        section('saved:quote', quoted, false), section('saved:list', listed, false)
      ], 'g', 2);
      await window.renderConversationDiagrams();
      const figures = [...document.querySelectorAll('.diagram')];
      return {
        waiting, unparsed, hidden,
        rendered: figures[0].dataset.diagramState === 'rendered' &&
          !!figures[0].querySelector('svg'),
        failedReadably: figures[1].dataset.diagramState === 'fallback' &&
          !!figures[1].querySelector('figcaption') && sourceVisible('not a diagram')
      };
      """#)
    for flag in ["waiting", "unparsed", "hidden", "rendered", "failedReadably"] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
  }

  @Test(.timeLimit(.minutes(1)))
  func tabAfterClosingFenceRemainsIncompleteLikeTheInstalledTokenizer() async throws {
    let page = StreamingPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      helpers + #"""
      const text = fence('flowchart LR\n  A --> B') + '\t';
      window.renderConversation([section('saved:reply', text, true)], 'g', 1);
      await window.renderConversationDiagrams();
      const waiting = document.querySelector('.diagram').dataset.diagramState === 'incomplete';
      const unparsed = !window.mermaid;
      const hidden = !sourceVisible('A --> B');
      window.renderConversation([
        section('saved:reply', text.slice(0, -1) + '  ', true)
      ], 'g', 2);
      await window.renderConversationDiagrams();
      return {waiting, unparsed, hidden,
        rendered: document.querySelector('.diagram').dataset.diagramState === 'rendered'};
      """#)
    for flag in ["waiting", "unparsed", "hidden", "rendered"] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
  }

  @Test(.timeLimit(.minutes(1)))
  func unclosedFenceWaitsWhileStreamingAndFailsReadablyOnceSaved() async throws {
    let page = StreamingPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      helpers + #"""
      const text = 'Intro\n\n\x60\x60\x60mermaid\nnot a diagram';
      window.renderConversation([section('progress', 'Intro\n\n\x60\x60\x60merm')], 'g', 1);
      const openingLineHidden = !document.querySelector('#content pre, .diagram');
      window.renderConversation([section('progress', text)], 'g', 2);
      await window.renderConversationDiagrams();
      const figure = document.querySelector('.diagram');
      const waiting = {
        state: figure.dataset.diagramState,
        status: figure.querySelector('.diagram-status').getClientRects().length > 0,
        hidden: !sourceVisible('not a diagram'),
        unparsed: !window.mermaid
      };
      window.renderConversation([section('progress', text, false), ], 'g', 3);
      const flagged = document.querySelector('.diagram').dataset.diagramState;
      window.renderConversation([section('saved', text)], 'g', 4);
      await window.renderConversationDiagrams();
      const saved = document.querySelector('.diagram');
      return {
        openingLineHidden, ...waiting, flagged,
        fallback: saved.dataset.diagramState,
        caption: saved.querySelector('figcaption.diagram-status')?.textContent ?? '',
        source: sourceVisible('not a diagram') &&
          saved.querySelector('pre > code').textContent === 'not a diagram'
      };
      """#)
    #expect(values["openingLineHidden"] as? Bool == true)
    #expect(values["state"] as? String == "incomplete")
    #expect(values["status"] as? Bool == true)
    #expect(values["hidden"] as? Bool == true)
    #expect(values["unparsed"] as? Bool == true)
    // A section named progress is the in-flight reply, so its fence still waits.
    #expect(values["flagged"] as? String == "incomplete")
    #expect(values["fallback"] as? String == "fallback")
    #expect((values["caption"] as? String ?? "").contains("could not be drawn"))
    #expect(values["source"] as? Bool == true)
  }

  @Test(.timeLimit(.minutes(1)))
  func changedSourceKeepsOldDiagramVisibleUntilReplacementSettles() async throws {
    let page = StreamingPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      helpers + #"""
      let revision = 1;
      const show = body => {
        revision += 1;
        window.renderConversation([section('map', fence(body))], 'g', revision);
      };
      window.renderConversation([section('map', fence('flowchart LR\n  Alpha --> Beta'))], 'g', 1);
      await window.renderConversationDiagrams();
      instrument();
      const slot = document.querySelector('.diagram-slot');
      const first = slot.querySelector('svg');
      const visible = node => node.isConnected && node.getClientRects().length > 0;

      let held = hold();
      show('flowchart LR\n  Alpha --> Gamma');
      const whileChanging = {
        oldVisible: visible(first),
        replacementHidden: slot.firstElementChild.hidden && slot.children.length === 2,
        noSource: !sourceVisible('Gamma')
      };
      held.release();
      await window.renderConversationDiagrams();
      const second = slot.querySelector('svg');
      const replaced = slot.children.length === 1 && second !== first && !first.isConnected &&
        slot.textContent.includes('Gamma');

      held = hold();
      show('not a diagram');
      const keptDuringFailure = visible(second);
      held.release();
      await window.renderConversationDiagrams();
      const failed = slot.children.length === 1 &&
        slot.firstElementChild.dataset.diagramState === 'fallback' && sourceVisible('not a diagram');

      show('flowchart LR\n  Alpha --> Kappa');
      await window.renderConversationDiagrams();
      const recovered = slot.firstElementChild.dataset.diagramState === 'rendered';
      const kappa = slot.querySelector('svg');
      held = hold();
      show('flowchart LR\n  Alpha --> Delta');
      const entered = await held.started;
      show('flowchart LR\n  Alpha --> Echo'); // Stale while Delta is still rendering.
      const kappaVisible = visible(kappa) && slot.children.length === 2;
      held.release();
      await window.renderConversationDiagrams();
      return {
        ...whileChanging, replaced, keptDuringFailure, failed, recovered, kappaVisible,
        latest: slot.children.length === 1 && slot.textContent.includes('Echo') &&
          !slot.textContent.includes('Delta'),
        sameSlot: document.querySelector('.diagram-slot') === slot,
        deltaEntered: entered.includes('Delta'),
        calls
      };
      """#)
    for flag in [
      "oldVisible", "replacementHidden", "noSource", "replaced", "keptDuringFailure", "failed",
      "recovered", "kappaVisible", "latest", "sameSlot", "deltaEntered",
    ] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
    let calls = try #require(values["calls"] as? [String])
    #expect(calls.last?.contains("Echo") == true)
    #expect(calls.contains { $0.contains("Delta") })
  }

  @Test(.timeLimit(.minutes(1)))
  func removedOrStaleSectionsIgnoreLateDiagramResults() async throws {
    let page = StreamingPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      helpers + #"""
      window.renderConversation([section('warm', fence('flowchart LR\n  A --> B'))], 'g', 1);
      await window.renderConversationDiagrams();
      instrument();
      const held = hold();
      window.renderConversation([
        section('keep', 'Kept text'), section('gone', fence('flowchart LR\n  Gone --> Away'))
      ], 'g', 2);
      const removed = document.querySelector('.diagram');
      const entered = await held.started; // Its render is in flight.
      window.renderConversation([section('keep', 'Kept text')], 'g', 3);
      window.renderConversation([section('gone', fence('flowchart LR\n  Stale --> Snapshot'))], 'g', 2);
      held.release();
      await window.renderConversationDiagrams();
      return {
        detached: !removed.isConnected && !removed.querySelector('svg'),
        noDiagram: !document.querySelector('.diagram'),
        staleIgnored: document.querySelectorAll('section').length === 1 &&
          document.querySelector('section').textContent.includes('Kept text'),
        goneEntered: entered.includes('Gone'),
        calls
      };
      """#)
    for flag in ["detached", "noDiagram", "staleIgnored", "goneEntered"] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
    #expect((values["calls"] as? [String])?.count == 1)
  }

  @Test(.timeLimit(.minutes(1)))
  func appearanceChangeKeepsDiagramAndReusesCachedTheme() async throws {
    let page = StreamingPage()
    page.view.appearance = NSAppearance(named: .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    _ = try await page.run(
      helpers + #"""
      window.renderConversation([section('map', fence('flowchart LR\n  Light --> Dark'))], 'g', 1);
      await window.renderConversationDiagrams();
      window.themeCalls = [];
      const real = window.mermaid.render.bind(window.mermaid);
      window.mermaid.render = (id, source) => { window.themeCalls.push(source); return real(id, source); };
      window.emptyDuringSwitch = 0;
      return {};
      """#)
    func waitForTheme(dark: Bool) async throws -> [String: Any] {
      let clock = ContinuousClock()
      let deadline = clock.now.advanced(by: .seconds(8))
      var values: [String: Any] = [:]
      while clock.now < deadline {
        values = try await page.run(
          """
          await window.renderConversationDiagrams();
          const svg = document.querySelector('.diagram svg');
          if (!svg) { window.emptyDuringSwitch += 1; }
          return {
            dark: matchMedia('(prefers-color-scheme: dark)').matches,
            replaced: !!svg && svg !== window.previousDiagram,
            calls: window.themeCalls.length,
            empty: window.emptyDuringSwitch,
            state: document.querySelector('.diagram').dataset.diagramState
          };
          """)
        if values["dark"] as? Bool == dark, values["replaced"] as? Bool == true,
           values["state"] as? String == "rendered" { break }
        try await Task.sleep(for: .milliseconds(20))
      }
      return values
    }
    func remember() async throws {
      _ = try await page.run(
        "window.previousDiagram = document.querySelector('.diagram svg'); return {};")
    }
    try await remember()
    page.view.appearance = NSAppearance(named: .darkAqua)
    let dark = try await waitForTheme(dark: true)
    #expect(dark["replaced"] as? Bool == true)
    #expect(dark["calls"] as? Int == 1)
    try await remember()
    page.view.appearance = NSAppearance(named: .aqua)
    let light = try await waitForTheme(dark: false)
    #expect(light["replaced"] as? Bool == true)
    #expect(light["calls"] as? Int == 1, "the light diagram comes from the cache")
    #expect(light["empty"] as? Int == 0)
  }

  @Test(.timeLimit(.minutes(1)))
  func answeredReviewBlocksRenderStaticSafeStructureAndUpdateInPlace() async throws {
    let page = StreamingPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      #"""
      const md = text => ({kind: 'markdown', text, children: []});
      const review = confidence => [{id: 'answer', expanded: false, blocks: [
        {kind: 'review', text: 'Probe', children: [
          md('Which **cache**?'),
          {kind: 'option', text: '', state: 'selectedIncorrect', children: [md('<b>A</b>')]},
          {kind: 'option', text: '', state: 'correct', children: [md('B')]},
          {kind: 'option', text: '', children: [md('C')]},
          {kind: 'option', text: '', state: 'toString', children: [md('D')]},
          {kind: 'response', text: '', state: 'incorrect', children: [
            {kind: 'label', text: confidence, children: []}
          ]},
          {kind: 'thinking', text: 'Your thinking', children: [md('I guessed')]},
          {kind: 'disclosure', text: 'Why', children: [md('Because')]}
        ]}
      ]}];
      window.renderConversation(review('Confidence 70%'), 'g', 1);
      const root = document.querySelector('.lesson-review');
      const options = [...root.querySelectorAll('.lesson-option')];
      const firstOption = options[0];
      const verdict = root.querySelector('.response-heading .answer-verdict');
      const result = {
        kind: root.querySelector(':scope > .review-kind').textContent,
        classes: options.map(o => o.className),
        marks: options.map(o => o.querySelectorAll('.option-mark svg').length),
        marksHidden: options.every(o => o.querySelector('.option-mark').getAttribute('aria-hidden') === 'true'),
        captions: options.map(o => o.querySelector('.option-state')?.textContent ?? ''),
        literal: options[0].querySelector('.option-content').textContent.trim() === '<b>A</b>' &&
          !root.querySelector('.option-content b'),
        heading: root.querySelector('.response-heading h3').textContent,
        verdict: verdict.textContent,
        verdictClass: verdict.className,
        verdictIcon: verdict.querySelector('svg')?.getAttribute('aria-hidden'),
        thinking: root.querySelector('.lesson-thinking .thinking-label').textContent,
        nestedDisclosure: root.querySelector('details')?.dataset.nativeExpanded,
        // Disclosures are the page's only control (decisions §1: answer controls stay native).
        noControls: !document.querySelector('#content input, #content button, #content select, #content [role]:not(summary), #content a'),
        summaryButton: root.querySelector('summary')?.getAttribute('role') === 'button' &&
          root.querySelector('summary')?.getAttribute('aria-expanded') === 'false',
      };
      window.renderConversation(review('Confidence 90%'), 'g', 2);
      result.preserved = document.querySelector('.lesson-review') === root &&
        root.querySelector('.lesson-option') === firstOption &&
        root.querySelector('.lesson-response .lesson-label').textContent === 'Confidence 90%';
      return result;
      """#)
    #expect(values["kind"] as? String == "Probe")
    #expect(values["classes"] as? [String] == [
      "lesson-option state-selectedIncorrect", "lesson-option state-correct",
      "lesson-option state-neutral", "lesson-option state-neutral",
    ])
    #expect(values["marks"] as? [Int] == [1, 1, 0, 0])
    #expect(values["captions"] as? [String] == ["Selected", "Correct answer", "", ""])
    #expect(values["heading"] as? String == "Your answer")
    #expect(values["verdict"] as? String == "Not correct")
    #expect(values["verdictClass"] as? String == "answer-verdict state-incorrect")
    #expect(values["verdictIcon"] as? String == "true")
    #expect(values["thinking"] as? String == "Your thinking")
    #expect(values["nestedDisclosure"] as? String == "false")
    for flag in ["marksHidden", "literal", "noControls", "summaryButton", "preserved"] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
  }
}
