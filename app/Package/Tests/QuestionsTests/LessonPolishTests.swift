import Foundation
import SwiftUI
import Testing
import WebKit

@testable import Questions
@testable import WebKitTestSupport

@MainActor
struct LessonPolishTests {
  /// Production WebKit at the shipping content widths. The never-shown window owns
  /// appearance; disposable PNGs support the visual review, not a pixel golden.
  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [480, 980])
  func polishedPageKeepsNeutralDiagramsAuthorshipAndQuietControls(
    dark: Bool,
    width: Int
  ) async throws {
    let page = OffscreenWebPage(width: CGFloat(width))
    let window = NSWindow(contentRect: page.view.frame, styleMask: [.borderless],
                          backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    window.contentView = page.view
    defer { page.view.stopLoading(); window.contentView = nil; window.close() }
    try await page.load()
    let card = QuestionCard(id: CardID("check"), content: .probe(
      text: "Which measure directly limits duplicate database lookups?",
      details: nil,
      options: [
        .init(
          value: "shared",
          markdown: "Coalesce concurrent misses for the same key.",
          description: nil
        ),
        .init(value: "ttl", markdown: "Increase every entry's time-to-live.", description: nil)
      ], multiSelect: false
    ), restored: .probe(
      selected: ["shared"], dontKnow: false, correct: true, correctValues: ["shared"],
      explanation: "One in-flight fetch serves the concurrent misses for that key.",
      confidence: 90, thinking: nil
    ))
    let review = try #require(card.documentSection(id: "check"))
    let sections: [LessonSection] = [
      .init(id: "lesson", blocks: [.init(
        .markdown,
        "When a popular key expires, each reader sees the same miss. Without coordination, they all start a database request.\n\n> [!IMPORTANT]\n> Concurrent misses on one key should wait for a single database request."
      )], author: .tutor),
      .init(id: "diagram", blocks: [.init(.markdown,
                                          "```mermaid\nflowchart LR\n  Client -->|read| Cache\n  Cache -->|miss: one fetch| Database\n```")]),
      .init(id: "sequence", blocks: [.init(.markdown,
                                           "```mermaid\nsequenceDiagram\nClient->>Cache: Read\nNote over Cache: Shared fetch\n```")]),
      .init(id: "learner", blocks: [.init(
        .plain,
        "So the cache should keep one pending fetch for that key, and every concurrent reader waits for it."
      )], author: .learner),
      .init(id: "reads", blocks: [.init(.process, "Looked through your files · 3 steps", children: [
        .init(
          .output,
          "A pending fetch is shared by all readers.",
          children: [.init(.label, "Read notes.md")]
        )
      ])]),
      .init(id: review.id, blocks: review.blocks + [.init(.reviewLater, "check")])
    ]
    let payload = String(decoding: try JSONEncoder().encode(sections), as: UTF8.self)
    let result = try await page.view.boundedJavaScript(#"""
    window.renderConversation(JSON.parse(payload), 'visual', 1);
    await document.fonts.ready;
    await window.renderConversationDiagrams();
    const content = document.querySelector('#content');
    const learner = document.querySelector('.learner-message');
    const summary = document.querySelector('summary');
    const button = document.querySelector('.review-later');
    const rects = [...document.querySelectorAll('.diagram .node > rect.label-container')];
    const actors = [...document.querySelectorAll('.diagram rect.actor')];
    const notes = [...document.querySelectorAll('.diagram rect.note')];
    const canvas = getComputedStyle(document.documentElement).backgroundColor;
    const rgb = value => {
      const c = document.createElement('canvas'), context = c.getContext('2d');
      context.fillStyle = value; context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0,3).join(',');
    };
    const neutral = value => {
      const channels = rgb(value).split(',').map(Number);
      return Math.max(...channels) - Math.min(...channels) <= 1;
    };
    return {height: Math.ceil(content.getBoundingClientRect().height),
      fits: content.scrollWidth <= innerWidth,
      authorship: learner.getAttribute('aria-label') === 'Your message' &&
        document.querySelector('section').getAttribute('aria-label') === 'Tutor message',
      noAuthorLabels: ![...document.querySelectorAll('.lesson-label')].some(n => ['You','Tutor'].includes(n.textContent)),
      strip: [getComputedStyle(learner).paddingTop, getComputedStyle(learner).paddingLeft,
              getComputedStyle(learner).borderRadius].join(','),
      disclosureSize: getComputedStyle(summary).fontSize,
      reviewSize: getComputedStyle(button).fontSize,
      reviewNeutral: getComputedStyle(button).color === getComputedStyle(summary).color,
      bookmark: !!button.querySelector('.icon-bookmark'),
      diagram: rects.length === 3 && rects.every(n => rgb(getComputedStyle(n).fill) === rgb(canvas) &&
        neutral(getComputedStyle(n).stroke)),
      sequence: actors.length >= 2 && notes.length === 1 && [...actors, ...notes].every(n =>
        rgb(getComputedStyle(n).fill) === rgb(canvas) && neutral(getComputedStyle(n).stroke)),
      dark: matchMedia('(prefers-color-scheme: dark)').matches};
    """#, arguments: ["payload": payload])
    let values = try #require(result as? [String: Any])
    for flag in [
      "fits",
      "authorship",
      "noAuthorLabels",
      "reviewNeutral",
      "bookmark",
      "diagram",
      "sequence"
    ] {
      #expect(values[flag] as? Bool == true, "\(flag), dark \(dark), width \(width)")
    }
    #expect(values["dark"] as? Bool == dark)
    #expect(values["strip"] as? String == "10px,14px,10px")
    #expect(values["disclosureSize"] as? String == "14px")
    #expect(values["reviewSize"] as? String == "13px")
    page.view.frame.size.height = try #require(values["height"] as? Double)
    let snapshot = try await page.view.takeSnapshot(configuration: nil)
    let tiff = try #require(snapshot.tiffRepresentation)
    let bitmap = try #require(NSBitmapImageRep(data: tiff))
    let png = try #require(bitmap.representation(using: .png, properties: [:]))
    let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent(
        "../../../../.scratch/tmp/ui-validation/polish-page",
        isDirectory: true
      )
      .standardizedFileURL
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try png.write(to: directory.appendingPathComponent("\(dark ? "dark" : "light")-\(width).png"))
    #expect(!window.isVisible)
    #expect(!window.isKeyWindow)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func processLabelFitsWithoutResizeObserverDelivery(graphemes: Bool) async throws {
    let page = OffscreenWebPage(width: 424)
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(#"""
    // Hidden WebKit can withhold observer delivery. Keep real DOM layout, but never
    // deliver the new process row's observer: the explicit geometry path must fit it.
    const originalObserver = window.ResizeObserver;
    window.ResizeObserver = class { observe() {} disconnect() {} };
    try {
      const target = graphemes ? '👩🏽‍💻e\u0301🇺🇸'.repeat(30) : 'long-reference-name-'.repeat(20);
      const full = 'PDF reader result for ' + target + ' in reference-folder';
      const section = text => [{id: 'pdf', expanded: false, blocks: [
        {kind: 'process', text, children: [{kind: 'output', text: 'Saved delivery'}]}
      ]}];
      const fitted = (summary, text) => {
        const shown = summary.querySelector('.process-label').textContent;
        const [head, tail] = shown.split('…');
        const segments = [...new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(text)];
        const boundaries = new Set(segments.map(segment => segment.index).concat(text.length));
        return shown.includes('…') && shown.length < text.length &&
          text.startsWith(head) && text.endsWith(tail) &&
          boundaries.has(head.length) && boundaries.has(text.length - tail.length) &&
          summary.getAttribute('aria-label') === text && summary.title === text;
      };
      window.renderConversation(section(full), 'g', 1);
      const summary = document.querySelector('summary');
      const initial = fitted(summary, full);
      const label = summary.querySelector('.process-label');
      const textNode = label.firstChild;
      const mutations = new MutationObserver(() => {});
      mutations.observe(label, {childList: true, characterData: true, subtree: true});
      window.measureConversation();
      window.measureConversation();
      const unchanged = mutations.takeRecords().length === 0 && label.firstChild === textNode;
      mutations.disconnect();
      const beforeFontChange = label.textContent;
      label.style.fontSize = '28px';
      window.measureConversation();
      const font = fitted(summary, full) && label.textContent.length < beforeFontChange.length;
      label.style.fontSize = '';
      window.measureConversation();
      const width = summary.clientWidth;
      const updated = full + ' updated';
      window.renderConversation(section(updated), 'g', 2);
      window.measureConversation();
      const update = fitted(summary, updated) && summary === document.querySelector('summary');
      document.querySelector('#content').style.width = '5000px';
      window.measureConversation();
      const wide = summary.querySelector('.process-label').textContent === updated;
      document.querySelector('#content').style.width = '';
      window.measureConversation();
      const narrow = fitted(summary, updated);
      window.renderConversation(section(full), 'reopened', 0);
      window.measureConversation();
      const reopened = fitted(document.querySelector('summary'), full);
      return {initial, unchanged, font, update, wide, narrow, reopened, width};
    } finally {
      window.ResizeObserver = originalObserver;
    }
    """#, arguments: ["graphemes": graphemes])
    let values = try #require(result as? [String: Any])
    try #require((values["width"] as? Double ?? 0) > 0)
    for flag in ["initial", "unchanged", "font", "update", "wide", "narrow", "reopened"] {
      #expect(values[flag] as? Bool == true, "\(flag), graphemes \(graphemes)")
    }
  }

  @Test(.timeLimit(.minutes(1)))
  func revealUsesPaseoStepsAndSafeGraphemeBoundaries() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(#"""
    const glyph = '👩🏽‍💻';
    const text = 'A' + glyph + 'e\u0301🇺🇸B';
    const boundaries = new Set([0, ...new Intl.Segmenter(undefined, {granularity: 'grapheme'})
      .segment(text)].map(segment => segment.index ?? 0).concat(text.length));
    const safe = Array.from({length: text.length + 1}, (_, revealed) =>
      visibleReveal({target: text, revealed, streaming: true})).every(part => boundaries.has(part.length));
    return {
      steps: [revealStep(150, 16), revealStep(150, 150), revealStep(150, 1000),
              revealStep(1, 1), revealStep(10, 0), revealStep(0, 10)],
      safe, surrogate: trimStreamingTail('A\ud83d') === 'A',
      joiner: trimStreamingTail('A\u200d') === 'A',
      flag: trimStreamingTail('A🇺') === 'A',
      pairedFlag: trimStreamingTail('A🇺🇸') === 'A🇺🇸',
      final: visibleReveal({target: 'A🇺', revealed: 3, streaming: false}) === 'A🇺'
    };
    """#)
    #expect(values["steps"] as? [Int] == [16, 150, 150, 1, 0, 0])
    for flag in ["safe", "surrogate", "joiner", "flag", "pairedFlag", "final"] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
  }

  @Test(.timeLimit(.minutes(1)))
  func reducedMotionReleasesBacklogAndProcessArrivalDoesNotReplay() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(#"""
    class Query extends EventTarget { constructor() { super(); this.matches = true; } }
    const motion = new Query();
    window.matchMedia = () => motion;
    Object.defineProperty(document, 'visibilityState', {get: () => 'visible'});
    const text = (value) => ({id: 'reply', streaming: true, blocks: [{kind: 'markdown', text: value}]});
    const process = (count) => ({id: 'read', expanded: true, blocks: [
      {kind: 'process', text: 'Looked through your files · ' + count + ' steps', children: [
        {kind: 'output', text: 'Literal output', children: [{kind: 'label', text: 'Read notes'}]}
      ]}
    ]});
    window.renderConversation([text('A')], 'g', 1);
    window.renderConversation([text('A long backlog')], 'g', 2);
    const paced = document.querySelector('section').textContent.trim() === 'A';
    motion.matches = false; motion.dispatchEvent(new Event('change'));
    const released = document.querySelector('section').textContent.trim() === 'A long backlog';
    window.renderConversation([text('A long backlog in reduced motion'), process(1)], 'g', 3);
    const unpaced = document.querySelector('section').textContent.trim() === 'A long backlog in reduced motion';
    const reducedArrival = !document.querySelector('.process-row').classList.contains('entering');
    window.renderConversation([text('A long backlog in reduced motion')], 'g', 4);
    motion.matches = true; motion.dispatchEvent(new Event('change'));
    window.renderConversation([text('A long backlog in reduced motion'), process(1)], 'g', 5);
    const row = document.querySelector('.process-row');
    const summary = row.parentElement;
    const output = document.querySelector('.lesson-output-step');
    const arrival = row.classList.contains('entering') && !summary.closest('section').classList.contains('entering');
    row.dispatchEvent(new AnimationEvent('animationend'));
    window.renderConversation([text('A long backlog in reduced motion'), process(2)], 'g', 6);
    const stable = document.querySelector('.process-row') === row &&
      document.querySelector('.lesson-output-step') === output && summary.parentElement.open;
    const replayed = row.classList.contains('entering');
    window.renderConversation([process(2)], 'reopened', 0);
    return {paced, released, unpaced, reducedArrival, arrival, stable, replayed,
      historyAnimated: document.querySelector('.process-row').classList.contains('entering')};
    """#)
    for flag in ["paced", "released", "unpaced", "reducedArrival", "arrival", "stable"] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
    #expect(values["replayed"] as? Bool == false)
    #expect(values["historyAnimated"] as? Bool == false)
  }

  @Test(.timeLimit(.minutes(1)))
  func disclosureReportsClickedSummaryOnOpenAndClose() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run("""
    window.renderConversation([{id: 's', expanded: false, blocks: [
      {kind: 'disclosure', text: 'Why', children: [{kind: 'markdown', text: 'Because.'}]}
    ]}], 'g', 1);
    const summary = document.querySelector('summary');
    const before = window.measureConversation();
    const anchor = before.anchors.find(a => a.id === anchorIDs.get(summary));
    summary.click();
    const opened = window.measureConversation();
    await new Promise(resolve => setTimeout(resolve, 0));
    const expanded = summary.getAttribute('aria-expanded');
    summary.click();
    const closed = window.measureConversation();
    return {openKeep: opened.keep === anchor.id, closeKeep: closed.keep === anchor.id,
      expanded, button: summary.getAttribute('role'), size: getComputedStyle(summary).fontSize,
      chevron: !!summary.querySelector('.icon-chevron')};
    """)
    #expect(values["openKeep"] as? Bool == true)
    #expect(values["closeKeep"] as? Bool == true)
    #expect(values["expanded"] as? String == "true")
    #expect(values["button"] as? String == "button")
    #expect(values["size"] as? String == "14px")
    #expect(values["chevron"] as? Bool == true)
  }

  @Test(.timeLimit(.minutes(1)))
  func streamingGrowthIsPacedButCompletionAndHistoryReleaseWhole() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(#"""
    // Deterministic frame clock: test the production scheduler, not wall-clock timing.
    const originalRAF = window.requestAnimationFrame;
    const originalCancel = window.cancelAnimationFrame;
    const originalMatch = window.matchMedia;
    let callbacks = new Map(), serial = 0;
    window.requestAnimationFrame = fn => { callbacks.set(++serial, fn); return serial; };
    window.cancelAnimationFrame = id => callbacks.delete(id);
    window.matchMedia = query => ({matches: query.includes('no-preference'), addEventListener() {}});
    Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'visible'});
    const frame = time => {
      const pending = [...callbacks.values()]; callbacks.clear();
      for (const fn of pending) fn(time);
    };
    const section = (text, streaming = true) => ({id: 'reply', streaming, blocks: [
      {kind: 'markdown', text}
    ]});
    window.renderConversation([section('First.\n\n')], 'g', 1);
    const node = document.querySelector('section');
    const paragraph = node.querySelector('p');
    const target = 'First.\n\n' + 'Steady output '.repeat(100);
    window.renderConversation([section(target)], 'g', 2);
    const initiallyHeld = node.textContent.trim() === 'First.';
    frame(100);
    const partial = node.textContent.length;
    frame(108); // Less than the 60 Hz interval: no commit.
    const throttled = node.textContent.length === partial;
    frame(117);
    const advanced = node.textContent.length > partial && node.textContent.length < target.length;
    window.renderConversation([section(target, false)], 'g', 3);
    const released = node.textContent.includes('Steady output '.repeat(100).trim());
    const identity = node === document.querySelector('section') && paragraph === node.querySelector('p');
    window.renderConversation([section(target, false)], 'history', 0);
    const history = document.querySelector('section').textContent.includes('Steady output '.repeat(100).trim());
    window.requestAnimationFrame = originalRAF;
    window.cancelAnimationFrame = originalCancel;
    window.matchMedia = originalMatch;
    return {initiallyHeld, throttled, advanced, released, identity, history};
    """#)
    for flag in ["initiallyHeld", "throttled", "advanced", "released", "identity", "history"] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
  }
}
