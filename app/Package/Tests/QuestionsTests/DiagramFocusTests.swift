import AppKit
import ShortcutKit
import Testing
import WebKit

@testable import Questions
@testable import WebKitTestSupport

@MainActor
struct DiagramFocusTests {
  @Test(.timeLimit(.minutes(1)))
  func mapAndLessonDiagramsHaveAnAgentPressableExpandControl() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      #"""
      window.renderConversation([
        {id: 'map', expanded: true, blocks: [{kind: 'markdown', text: '```mermaid\ngraph TD\nn0["Map landmark"] --> n1["Next"]\n```'}]},
        {id: 'lesson', expanded: true, blocks: [{kind: 'markdown', text: '```mermaid\nsequenceDiagram\nClient->>Cache: Read\n```'}]}
      ], 'focus', 1);
      await window.renderConversationDiagrams();
      return {labels: [...document.querySelectorAll('.diagram button')].map(b => b.getAttribute('aria-label')),
        diagrams: document.querySelectorAll('.diagram svg').length};
      """#
    )
    #expect(values["diagrams"] as? Int == 2)
    #expect(values["labels"] as? [String] == ["Expand diagram", "Expand diagram"])
  }

  @Test(.timeLimit(.minutes(1)), arguments: [480, 980])
  func expandedDiagramStartsAtFitAndNativeControlsRespectTheFloorAndCeiling(
    width: Int
  ) async throws {
    let focus = DiagramFocusController(
      svg: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 3200 2000\"><text x=\"10\" y=\"30\">Large map</text></svg>",
      size: NSSize(width: width, height: 600)
    )
    defer { focus.close() }
    focus.panel.contentView?.layoutSubtreeIfNeeded()
    try await waitUntil { focus.ready }
    let view = focus.webView
    let initial = try await state(view)
    let floor = try #require(initial["floor"] as? Double)
    #expect(initial["zoom"] as? Double == floor)
    #expect(floor < 1)
    let initialX = try #require(initial["x"] as? Double)
    let initialY = try #require(initial["y"] as? Double)
    #expect(initialX >= 7.9)
    #expect(initialY >= 7.9)
    #expect(3200 * floor <= view.bounds.width)
    #expect(2000 * floor <= view.bounds.height)
    let buttons = controls(focus.panel.contentView!)
    #expect(Set(buttons.compactMap { $0.accessibilityLabel() }) == [
      "Zoom in", "Zoom out", "Fit diagram to view", "Close"
    ])
    let plus = try #require(buttons.first { $0.accessibilityLabel() == "Zoom in" })
    let minus = try #require(buttons.first { $0.accessibilityLabel() == "Zoom out" })
    let fit = try #require(buttons.first { $0.accessibilityLabel() == "Fit diagram to view" })
    plus.performClick(nil)
    let enlarged = try await state(view)
    #expect((enlarged["zoom"] as? Double ?? 0) > floor)
    minus.performClick(nil)
    let smaller = try await state(view)
    #expect((smaller["zoom"] as? Double ?? 0) < (enlarged["zoom"] as? Double ?? 0))
    _ = try await view.boundedJavaScript("window.diagramFocus.zoom(10000); return true")
    let maximum = try await state(view)
    #expect(maximum["zoom"] as? Double == 4)
    plus.performClick(nil)
    let stillMaximum = try await state(view)
    #expect(stillMaximum["zoom"] as? Double == 4)
    fit.performClick(nil)
    let fitted = try await state(view)
    #expect(fitted["zoom"] as? Double == floor)
    #expect(fitted["x"] as? Double == initialX)
    #expect(fitted["y"] as? Double == initialY)
    minus.performClick(nil)
    let stillFitted = try await state(view)
    #expect(stillFitted["zoom"] as? Double == floor)
    var closed = false
    focus.onClose = { closed = true }
    let close = try #require(buttons.first { $0.accessibilityLabel() == "Close" })
    close.performClick(nil)
    #expect(closed)
    #expect(focus.panel.isVisible == false)
  }

  @Test(.timeLimit(.minutes(1)))
  func expandBridgeOpensTheRenderedSVGAndCloseKeepsTheReader() async throws {
    let page = OffscreenWebPage()
    // Inject presentation success: exercise retention and close without showing a window.
    let coordinator = ConversationCoordinator(presentDiagram: { _, _ in true })
    page.view.configuration.userContentController.add(coordinator, name: "diagramFocus")
    let parent = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1776, height: 1114),
                          styleMask: [.titled], backing: .buffered, defer: false)
    parent.isReleasedWhenClosed = false
    parent.contentView = page.view
    defer {
      coordinator.cancel()
      page.view.configuration.userContentController
        .removeScriptMessageHandler(forName: "diagramFocus")
      page.view.stopLoading()
      parent.close()
    }
    try await page.load()
    _ = try await page.run(
      #"""
      const nodes = Array.from({length: 36}, (_, i) => `n${i}["Landmark ${i}"]`);
      const edges = nodes.slice(1).map((_, i) => `n${i} --> n${i+1}`);
      window.renderConversation([{id:'map', expanded:true, blocks:[{kind:'markdown',
        text:'```mermaid\ngraph TD\n'+nodes.concat(edges).join('\n')+'\n```'}]}], 'focus', 1);
      await window.renderConversationDiagrams();
      window.inlineSVG = document.querySelector('.diagram-scroll > svg');
      window.inlineMarkup = inlineSVG.outerHTML;
      document.querySelector('.diagram-expand').click();
      return {};
      """#
    )
    try await waitUntil { coordinator.diagramFocus?.ready == true }
    let focus = try #require(coordinator.diagramFocus)
    #expect(focus.panel.contentLayoutRect.width == parent.contentLayoutRect.width - 32)
    #expect(focus.panel.contentLayoutRect.height == parent.contentLayoutRect.height - 32)
    #expect(focus.panel.contentLayoutRect.width > 1000)
    #expect(focus.panel.contentLayoutRect.height > 760)
    let opened = try await focus.webView.boundedJavaScript(
      "return {text: document.getElementById('diagram-focus').textContent, state: window.diagramFocus.state}"
    )
    let values = try #require(opened as? [String: Any])
    #expect((values["text"] as? String)?.contains("Landmark 35") == true)
    let fitted = try #require(values["state"] as? [String: Any])
    #expect(fitted["zoom"] as? Double == fitted["floor"] as? Double)
    let escape = try #require(NSEvent.keyEvent(
      with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0,
      windowNumber: focus.panel.windowNumber, context: nil, characters: "\u{1b}",
      charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53
    ))
    #expect(focus.panel.performKeyEquivalent(with: escape))
    #expect(coordinator.diagramFocus == nil)
    #expect(parent.contentView === page.view)
    let unchanged = try await page.run(
      "return {same: document.querySelector('.diagram-scroll > svg') === inlineSVG && inlineSVG.outerHTML === inlineMarkup}"
    )
    #expect(unchanged["same"] as? Bool == true)
    #expect(parent.isVisible == false)
  }

  @Test
  func alternateReadsTheCurrentStoreAndOnlyClosesAnActiveSheet() throws {
    let suite = "DiagramFocusTests-\(UUID())"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let shortcuts = ShortcutStore(defaults: defaults)
    var active = false
    var closed = 0
    let content = DiagramFocusContent(
      shortcuts: shortcuts, isActiveSheet: { active }, close: { closed += 1 }
    )
    let old = try key("j", code: 38, modifiers: .command)
    let changed = try key("y", code: 16, modifiers: .command)
    try #require(shortcuts.assign(.init("j", command: true), to: .closeDiagram) == nil)
    #expect(!content.performKeyEquivalent(with: old))
    #expect(closed == 0)

    active = true
    #expect(content.performKeyEquivalent(with: old))
    #expect(closed == 1)
    try #require(shortcuts.assign(.init("y", command: true), to: .closeDiagram) == nil)
    #expect(!content.performKeyEquivalent(with: old))
    let repeatEvent = try key("y", code: 16, modifiers: .command, repeatKey: true)
    #expect(content.performKeyEquivalent(with: repeatEvent))
    #expect(closed == 1)
    #expect(content.performKeyEquivalent(with: changed))
    #expect(closed == 2)
    try #require(shortcuts.assign(nil, to: .closeDiagram) == nil)
    #expect(!content.performKeyEquivalent(with: changed))
    #expect(closed == 2)
  }

  @Test
  func unattachedDiagramIgnoresAlternateButEscapeAndCancelStillClose() throws {
    let suite = "DiagramFocusTests-\(UUID())"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let shortcuts = ShortcutStore(defaults: defaults)
    try #require(shortcuts.assign(.init("j", command: true), to: .closeDiagram) == nil)
    let svg = "<svg viewBox=\"0 0 100 100\"></svg>"
    let focus = DiagramFocusController(
      svg: svg, size: NSSize(width: 500, height: 400), shortcuts: shortcuts
    )
    defer { focus.close() }
    var closed = 0
    focus.onClose = { closed += 1 }
    let alternate = try key("j", code: 38, modifiers: .command)
    #expect(!focus.panel.performKeyEquivalent(with: alternate))
    #expect(closed == 0)
    let escape = try key("\u{1b}", code: 53, windowNumber: focus.panel.windowNumber)
    #expect(focus.panel.performKeyEquivalent(with: escape))
    #expect(closed == 1)

    try #require(shortcuts.assign(nil, to: .closeDiagram) == nil)
    let next = DiagramFocusController(
      svg: svg, size: NSSize(width: 500, height: 400), shortcuts: shortcuts
    )
    defer { next.close() }
    next.onClose = { closed += 1 }
    next.panel.cancelOperation(nil)
    #expect(closed == 2)
    #expect(!focus.panel.isVisible && !next.panel.isVisible)
  }

  @Test(.timeLimit(.minutes(1)))
  func wheelZoomAnchorsAtTheCursorAndPanLocksAtFit() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      #"""
      const host = document.createElement('div');
      host.style.cssText = 'width:600px;height:400px;position:relative';
      document.body.append(host);
      const focus = window.createDiagramFocus(host, '<svg viewBox="0 0 2000 1200"></svg>');
      const start = focus.state;
      const rect = host.getBoundingClientRect();
      host.dispatchEvent(new WheelEvent('wheel', {deltaY:-100, clientX:rect.left+140, clientY:rect.top+90}));
      const enlarged = focus.state;
      const anchorX = (140 - enlarged.x) / enlarged.zoom - (140 - start.x) / start.zoom;
      const anchorY = (90 - enlarged.y) / enlarged.zoom - (90 - start.y) / start.zoom;
      // Capture requires a real pointer; the move path is the same after pointerdown.
      host.setPointerCapture = () => {};
      const pan = () => {
        host.dispatchEvent(new PointerEvent('pointerdown', {button:0, clientX:20, clientY:20}));
        host.dispatchEvent(new PointerEvent('pointermove', {clientX:80, clientY:55}));
        host.dispatchEvent(new PointerEvent('pointerup'));
      };
      pan();
      const moved = focus.state;
      focus.zoom(0.0001);
      const fitted = focus.state;
      pan();
      return {anchorX, anchorY, dx:moved.x-enlarged.x, dy:moved.y-enlarged.y,
        floor:fitted.zoom===fitted.floor, locked:focus.state.x===fitted.x && focus.state.y===fitted.y};
      """#
    )
    #expect(abs(values["anchorX"] as? Double ?? 1) < 0.000001)
    #expect(abs(values["anchorY"] as? Double ?? 1) < 0.000001)
    #expect(values["dx"] as? Double == 60)
    #expect(values["dy"] as? Double == 35)
    #expect(values["floor"] as? Bool == true)
    #expect(values["locked"] as? Bool == true)
  }

  @Test(.timeLimit(.minutes(1)))
  func wideDiagramsKeepExpandVisibleAndZoomEasesOnlyOutsideDragging() async throws {
    let page = OffscreenWebPage(width: 600)
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.run(
      #"""
      window.renderConversation([{id:'wide',expanded:true,blocks:[{kind:'markdown',
        text:'```mermaid\nflowchart LR\nA --> B\n```'}]}], 'wide', 1);
      await window.renderConversationDiagrams();
      const figure = document.querySelector('.diagram');
      const svg = figure.querySelector('svg');
      svg.style.width = '2000px'; svg.style.maxWidth = 'none';
      const scroller = figure.querySelector('.diagram-scroll') ?? figure;
      const button = figure.querySelector('.diagram-expand');
      const before = button.getBoundingClientRect().left;
      scroller.scrollLeft = 500;
      const shift = button.getBoundingClientRect().left - before;
      const host = document.createElement('div');
      host.style.cssText = 'width:600px;height:400px;position:relative';
      document.body.append(host);
      const focus = window.createDiagramFocus(host, '<svg viewBox="0 0 2000 1200"></svg>');
      focus.zoom(2);
      const chart = host.querySelector('svg');
      const zoomTransition = chart.style.transition;
      host.setPointerCapture = () => {};
      host.dispatchEvent(new PointerEvent('pointerdown', {button:0, clientX:20, clientY:20}));
      const dragTransition = chart.style.transition;
      host.dispatchEvent(new PointerEvent('pointerup'));
      return {shift, scrolled: scroller.scrollLeft, zoomTransition, dragTransition,
        endTransition: chart.style.transition,
        reduced: matchMedia('(prefers-reduced-motion: reduce)').matches};
      """#
    )
    #expect(result["scrolled"] as? Double == 500)
    #expect(result["shift"] as? Double == 0)
    let transition = result["reduced"] as? Bool == true ? "none" : "transform 180ms ease-out"
    #expect(result["zoomTransition"] as? String == transition)
    #expect(result["dragTransition"] as? String == "none")
    #expect(result["endTransition"] as? String == transition)
  }

  @Test(.timeLimit(.minutes(1)))
  func refusedPresentationDoesNotRetainAHiddenFocusView() async throws {
    let page = OffscreenWebPage()
    var attempts = 0
    weak var rejected: DiagramFocusController?
    let coordinator = ConversationCoordinator(presentDiagram: { focus, parent in
      attempts += 1
      rejected = focus
      return focus.present(on: parent)
    })
    let parent = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 500),
                          styleMask: [.titled], backing: .buffered, defer: false)
    parent.isReleasedWhenClosed = false
    parent.contentView = page.view
    page.view.configuration.userContentController.add(coordinator, name: "diagramFocus")
    defer {
      coordinator.cancel()
      page.view.configuration.userContentController
        .removeScriptMessageHandler(forName: "diagramFocus")
      page.view.stopLoading()
      parent.close()
    }
    try await page.load()
    _ = try await page.view.boundedJavaScript(
      "window.webkit.messageHandlers.diagramFocus.postMessage({svg:'<svg viewBox=\"0 0 100 100\"></svg>'}); return true"
    )
    try await waitUntil { attempts == 1 }
    #expect(coordinator.diagramFocus == nil)
    #expect(rejected == nil)
    #expect(parent.attachedSheet == nil)
    #expect(parent.isVisible == false)
  }

  private func key(
    _ text: String, code: UInt16, modifiers: NSEvent.ModifierFlags = [],
    windowNumber: Int = 0, repeatKey: Bool = false
  ) throws -> NSEvent {
    try #require(NSEvent.keyEvent(
      with: .keyDown, location: .zero, modifierFlags: modifiers, timestamp: 0,
      windowNumber: windowNumber, context: nil, characters: text,
      charactersIgnoringModifiers: text, isARepeat: repeatKey, keyCode: code
    ))
  }

  private func controls(_ view: NSView) -> [NSButton] {
    (view as? NSButton).map { [$0] } ?? view.subviews.flatMap(controls)
  }

  private func state(_ view: WKWebView) async throws -> [String: Any] {
    try #require(try await view
      .boundedJavaScript("return window.diagramFocus.state") as? [String: Any])
  }

  private func waitUntil(_ condition: () -> Bool) async throws {
    let deadline = ContinuousClock.now.advanced(by: .seconds(15))
    while !condition(), ContinuousClock.now < deadline {
      try await Task.sleep(for: .milliseconds(10))
    }
    try #require(condition(), "Focus view did not become ready")
  }

}
