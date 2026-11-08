import Foundation
import Testing
import WebKit

@testable import Questions

private let helpers = #"""
const section = (id, text, streaming = false) => ({
  id, streaming, expanded: false, blocks: [
    {kind: 'label', text: 'Tutor', children: []},
    {kind: 'markdown', text, children: []}
  ]
});
const entering = () => [...document.querySelectorAll('#content > section.entering')]
  .map(node => node.dataset.sectionId);
// The test page is hidden and cannot change the system setting, so both are emulated: a
// stand-in for the motion media query and a settable visibility state.
class FakeMotionQuery extends EventTarget {
  constructor() { super(); this.matches = true; }
}
const motion = new FakeMotionQuery();
const realMatchMedia = window.matchMedia.bind(window);
window.matchMedia = query =>
  query === '(prefers-reduced-motion: no-preference)' ? motion : realMatchMedia(query);
let visibility = 'visible';
Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => visibility});
const allowMotion = allowed => {
  motion.matches = allowed;
  motion.dispatchEvent(new Event('change'));
};
const setVisibility = state => {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
};
"""#

/// DESIGN.md "Motion": only a section appended to a page already showing this conversation
/// fades in. History, a reopened session and replaced content appear at once.
@MainActor
struct SectionEntranceTests {
  @Test(.timeLimit(.minutes(1)))
  func onlyNewlyAppendedSectionsFadeIn() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      helpers + #"""
      // Opening a session: the page starts empty, then saved history arrives at once.
      window.renderConversation([], 'g', 1);
      window.renderConversation([section('a', 'One'), section('b', 'Two')], 'g', 2);
      const history = entering();
      // A new reply streams in after it, then grows and is saved under the same identity.
      window.renderConversation(
        [section('a', 'One'), section('b', 'Two'), section('c', 'Th', true)], 'g', 3);
      const appended = entering();
      const appendedNode = document.querySelector('section[data-section-id="c"]');
      window.renderConversation(
        [section('a', 'One'), section('b', 'Two'), section('c', 'Three', false)], 'g', 4);
      const grown = entering().filter(id => id !== 'c');
      const sameNode = document.querySelector('section[data-section-id="c"]') === appendedNode;
      // A streamed fallback replaced by its saved section is content already on screen.
      window.renderConversation(
        [section('a', 'One'), section('b', 'Two'), section('c', 'Three'),
         section('progress', 'Four', true)], 'g', 5);
      window.renderConversation(
        [section('a', 'One'), section('b', 'Two'), section('c', 'Three'),
         section('d', 'Four')], 'g', 6);
      const replaced = entering().includes('d');
      // A new page generation (a reopened session) shows its history without motion.
      window.renderConversation([section('x', 'Saved'), section('y', 'Saved too')], 'h', 1);
      const reopened = entering();
      return {history, appended, grown, sameNode, replaced, reopened};
      """#
    )
    #expect(values["history"] as? [String] == [])
    #expect(values["appended"] as? [String] == ["c"])
    #expect(values["grown"] as? [String] == [])
    #expect(values["sameNode"] as? Bool == true)
    #expect(values["replaced"] as? Bool == false)
    #expect(values["reopened"] as? [String] == [])
  }

  /// The fade is opacity only, so it never moves an anchor the follow policy measures.
  @Test(.timeLimit(.minutes(1)))
  func entranceIsOpacityOnly() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      helpers + #"""
      window.renderConversation([section('a', 'One')], 'g', 1);
      window.renderConversation([section('a', 'One'), section('b', 'Two')], 'g', 2);
      const node = document.querySelector('section[data-section-id="b"]');
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const style = getComputedStyle(node);
      const properties = node.getAnimations().flatMap(animation =>
        animation.effect.getKeyframes().flatMap(frame => Object.keys(frame)
          .filter(key => !['offset', 'computedOffset', 'easing', 'composite'].includes(key))));
      return {reduced, animation: style.animationName, duration: style.animationDuration,
              transform: style.transform, properties: [...new Set(properties)]};
      """#
    )
    let reduced = try #require(values["reduced"] as? Bool)
    #expect(values["animation"] as? String == (reduced ? "none" : "lesson-enter"))
    if !reduced { #expect(values["duration"] as? String == "0.2s") }
    #expect(values["transform"] as? String == "none")
    #expect(values["properties"] as? [String] == (reduced ? [] : ["opacity"]))
  }

  /// The page cannot switch the system setting, so the stylesheet is checked as written: every
  /// animation and transition sits inside the no-preference media rule.
  @Test
  func reduceMotionLeavesNothingThatAnimates() throws {
    let css = try String(
      contentsOf: LessonCoordinator.directory.appendingPathComponent("lesson.css"),
      encoding: .utf8
    )
    let gate = "@media (prefers-reduced-motion: no-preference)"
    let opening = try #require(css.range(of: gate))
    var depth = 0
    var end = opening.upperBound
    for index in css[opening.upperBound...].indices {
      if css[index] == "{" { depth += 1 }
      if css[index] == "}" {
        depth -= 1
        if depth == 0 { end = css.index(after: index); break }
      }
    }
    let gated = String(css[opening.lowerBound..<end])
    let outside = css.replacingCharacters(in: opening.lowerBound..<end, with: "")
    #expect(gated.contains("animation: lesson-enter"))
    // Declarations, not comments: `animation…:` or `transition…:`.
    #expect(outside.firstMatch(of: /(animation|transition)(-[a-z]+)?\s*:/) == nil)
    #expect(css.components(separatedBy: gate).count == 2)
  }

  /// A finished entrance clears its class, so moving the node later cannot replay it. The
  /// hidden test page never advances its timeline, so the end is dispatched as WebKit would.
  @Test(.timeLimit(.minutes(1)))
  func finishedEntranceClearsItsClass() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      helpers + #"""
      window.renderConversation([section('a', 'One')], 'g', 1);
      window.renderConversation([section('a', 'One'), section('b', 'Two')], 'g', 2);
      const node = document.querySelector('section[data-section-id="b"]');
      const started = node.classList.contains('entering');
      node.dispatchEvent(new AnimationEvent('animationend', {animationName: 'lesson-enter'}));
      return {started, cleared: !node.classList.contains('entering')};
      """#
    )
    #expect(values["started"] as? Bool == true)
    #expect(values["cleared"] as? Bool == true)
  }

  /// Reduce Motion or a hidden page never leaves a section marked to fade: turning motion back
  /// on later must not replay an arrival on text already read, and a timeline that never runs
  /// must not leave a section invisible.
  @Test(.timeLimit(.minutes(1)))
  func motionPreferenceAndVisibilityNeverLeaveAPendingFade() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      helpers + #"""
      const ids = [];
      const render = (...names) => {
        ids.push(...names.filter(name => !ids.includes(name)));
        window.renderConversation(ids.map(id => section(id, id)), 'g', ids.length);
      };
      render('a');
      render('b');
      const fadingBeforeReduce = entering();
      allowMotion(false);
      const afterReduce = entering();
      render('c');
      const whileReduced = entering();
      allowMotion(true);
      const afterRestore = entering();
      render('d');
      const fadingBeforeHide = entering();
      setVisibility('hidden');
      const afterHide = entering();
      render('e');
      const whileHidden = entering();
      setVisibility('visible');
      render('f');
      // The hidden test page never advances its animation timeline: only the fallback ends it.
      const deadline = Date.now() + 3000;
      while (entering().length && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return {fadingBeforeReduce, afterReduce, whileReduced, afterRestore,
              fadingBeforeHide, afterHide, whileHidden, afterFallback: entering()};
      """#
    )
    #expect(values["fadingBeforeReduce"] as? [String] == ["b"])
    #expect(values["afterReduce"] as? [String] == [])
    #expect(values["whileReduced"] as? [String] == [])
    #expect(values["afterRestore"] as? [String] == [])
    #expect(values["fadingBeforeHide"] as? [String] == ["d"])
    #expect(values["afterHide"] as? [String] == [])
    #expect(values["whileHidden"] as? [String] == [])
    #expect(values["afterFallback"] as? [String] == [])
  }

  /// The fallback counts from the section being on the page, not from its creation: a slow
  /// render must not end the mark before the fade has had its time.
  @Test(.timeLimit(.minutes(1)))
  func fallbackStartsAfterASlowRender() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      helpers + #"""
      window.renderConversation([section('a', 'a')], 'g', 1);
      // Rendering finishes synchronously; hold it past the fade's fallback.
      const diagrams = window.renderConversationDiagrams;
      window.renderConversationDiagrams = () => {
        const until = performance.now() + 600;
        while (performance.now() < until) {}
        return diagrams();
      };
      window.renderConversation([section('a', 'a'), section('b', 'b')], 'g', 2);
      window.renderConversationDiagrams = diagrams;
      await new Promise(resolve => setTimeout(resolve, 50));
      const afterRender = entering();
      const deadline = Date.now() + 3000;
      while (entering().length && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return {afterRender, afterFallback: entering()};
      """#
    )
    #expect(values["afterRender"] as? [String] == ["b"])
    #expect(values["afterFallback"] as? [String] == [])
  }
}
