import AppKit
import ShortcutKit
import SwiftUI
import Testing

@testable import Session

extension OffscreenReadingTests {
  @Suite(.serialized)
  @MainActor
  struct ShortcutsSettingsTests {}
}

extension OffscreenReadingTests.ShortcutsSettingsTests {
  @Test func stagedConflictNamesItsOwnerAndDoesNotMutateEitherBinding() throws {
    let (store, dispose) = try makeStore()
    defer { dispose() }
    var draft = ShortcutSettingsDraft(action: .toggleSidebar)
    let original = try #require(store.chord(.toggleSidebar))
    let reload = try #require(store.chord(.reload))
    draft.record(reload)

    #expect(draft.keycaps == ["⌘", "R"])
    #expect(draft.problem(in: store)?.contains(ShortcutAction.reload.title) == true)
    #expect(draft.canApply(in: store) == false)
    let appliedConflict = draft.apply(to: store)
    #expect(appliedConflict == false)
    #expect(store.chord(.reload) == reload)
    #expect(store.chord(.toggleSidebar) == original)

    let proposed = ShortcutChord("s", command: true, option: true)
    draft.record(proposed)
    #expect(draft.keycaps == ["⌥", "⌘", "S"])
    #expect(draft.canApply(in: store))
    #expect(store.chord(.toggleSidebar) == original)
    let applied = draft.apply(to: store)
    #expect(applied)
    #expect(store.chord(.toggleSidebar) == proposed)
  }

  @Test func choosingAnAlternateClearsAndRestoresOnlyThatSlot() throws {
    let (store, dispose) = try makeStore()
    defer { dispose() }
    let primary = store.chord(.submitAnswer)
    let factory = try #require(store.chord(.submitAnswer, slot: 1))
    var draft = ShortcutSettingsDraft(action: .submitAnswer)
    draft.slot = 1

    let cleared = draft.clear(in: store)
    #expect(cleared)
    #expect(store.chord(.submitAnswer, slot: 1) == nil)
    #expect(store.isCustomized(.submitAnswer, slot: 1))
    #expect(store.chord(.submitAnswer) == primary)
    let restored = draft.restore(in: store)
    #expect(restored)
    #expect(store.chord(.submitAnswer, slot: 1) == factory)
    #expect(store.chord(.submitAnswer) == primary)
  }

  @Test func failedRestoreKeepsTheOldBindingAndNamesTheConflictingAction() throws {
    let (store, dispose) = try makeStore()
    defer { dispose() }
    let originalSidebar = try #require(store.chord(.toggleSidebar))
    let customizedSidebar = ShortcutChord("s", command: true, option: true)
    try #require(store.assign(customizedSidebar, to: .toggleSidebar) == nil)
    try #require(store.assign(originalSidebar, to: .reload) == nil)

    var draft = ShortcutSettingsDraft(action: .toggleSidebar)
    let restored = draft.restore(in: store)
    #expect(restored == false)
    #expect(draft.problem(in: store)?.contains(ShortcutAction.reload.title) == true)
    #expect(store.chord(.toggleSidebar) == customizedSidebar)
    #expect(store.chord(.reload) == originalSidebar)
  }

  @Test func onlyTheFocusedCaptureViewClaimsAnEquivalentBeforeTheMenu() throws {
    let window = RecorderTestWindow()
    defer { window.close() }
    let root = try #require(window.contentView)
    let view = ShortcutCaptureView(frame: NSRect(x: 0, y: 0, width: 200, height: 60))
    let text = NSTextView(frame: NSRect(x: 0, y: 80, width: 200, height: 60))
    root.addSubview(view)
    root.addSubview(text)
    var inputs: [ShortcutCaptureView.Input] = []
    view.onCapture = { inputs.append($0) }

    let commandR = try event("r", .command, 15, in: window)
    try #require(window.makeFirstResponder(view))
    #expect(window.performKeyEquivalent(with: commandR))
    #expect(inputs == [.chord(ShortcutChord("r", command: true))])

    try #require(window.makeFirstResponder(text))
    text.setMarkedText(
      "marked", selectedRange: NSRange(location: 6, length: 0),
      replacementRange: NSRange(location: NSNotFound, length: 0))
    try #require(text.hasMarkedText())
    #expect(view.performKeyEquivalent(with: commandR) == false)
    #expect(inputs.count == 1)
    #expect(text.hasMarkedText())
    #expect(text.string == "marked")

    try #require(window.makeFirstResponder(view))
    window.keyStatusForTesting = false
    #expect(view.performKeyEquivalent(with: commandR) == false)
    #expect(inputs.count == 1)
  }

  @Test func keyDownDistinguishesTabEscapeDeleteRepeatsAndDeadKeys() throws {
    let window = RecorderTestWindow()
    defer { window.close() }
    let view = ShortcutCaptureView(frame: NSRect(x: 0, y: 0, width: 200, height: 60))
    var inputs: [ShortcutCaptureView.Input] = []
    var traversal: [Bool] = []
    view.onCapture = { inputs.append($0) }
    view.onTab = { traversal.append($0) }
    window.contentView = view
    try #require(window.makeFirstResponder(view))
    #expect(view.inputContext == nil)

    view.keyDown(with: try event("\r", [], 36, in: window))
    view.keyDown(with: try event("\r", [], 36, repeatKey: true, in: window))
    view.keyDown(with: try event("", .option, 14, ignoringModifiers: "e", in: window))
    view.keyDown(with: try event("\t", [], 48, in: window))
    view.keyDown(with: try event("\u{19}", .shift, 48, in: window))
    view.keyDown(with: try event("\u{1b}", [], 53, in: window))
    view.keyDown(with: try event("\u{7f}", [], 51, in: window))
    #expect(inputs == [.chord(ShortcutChord("return")), .cancel, .clear])
    #expect(traversal == [false, true])
  }

  @Test(.timeLimit(.minutes(1)))
  func groupedPaneArmsOneRecorderAndCancelAndWindowBlurDiscardCandidates() async throws {
    let (store, dispose) = try makeStore()
    defer { dispose() }
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    fixture.host.rootView = AnyView(ShortcutsSettingsView(store: store))

    let original = store.chord(.toggleSidebar)
    let proposed = ShortcutChord("s", command: true, option: true)
    let useLabel = "Use Shortcut"
    let press = NSSelectorFromString("accessibilityPerformPress")

    try await fixture.wait("Shortcut rows are mounted") {
      (try? fixture.accessibilityElement(ShortcutAction.toggleSidebar.title)) != nil
    }
    func openRecorder() async throws -> ShortcutCaptureView {
      _ = try fixture.accessibilityElement(ShortcutAction.toggleSidebar.title).perform(press)
      try await fixture.wait("One inline recorder has first responder") {
        let recorders = fixture.descendants(of: ShortcutCaptureView.self)
        return recorders.count == 1 && fixture.window.firstResponder === recorders.first
      }
      let capture = try #require(fixture.descendants(of: ShortcutCaptureView.self).first)
      let handleInput = try #require(capture.onCapture)
      handleInput(.chord(proposed))
      try await fixture.wait("Use Shortcut becomes available without saving") {
        (try? fixture.accessibilityElement(useLabel).accessibilityEnabledValue) == true
      }
      #expect(store.chord(.toggleSidebar) == original)
      return capture
    }

    _ = try await openRecorder()
    _ = try fixture.accessibilityElement("Cancel").perform(press)
    try await fixture.wait("Cancel removes the recorder") {
      fixture.descendants(of: ShortcutCaptureView.self).isEmpty
    }
    #expect(store.chord(.toggleSidebar) == original)

    _ = try await openRecorder()
    NotificationCenter.default.post(name: NSWindow.didResignKeyNotification, object: fixture.window)
    try await fixture.wait("Window blur removes the recorder") {
      fixture.descendants(of: ShortcutCaptureView.self).isEmpty
    }
    #expect(store.chord(.toggleSidebar) == original)

    _ = try await openRecorder()
    _ = try fixture.accessibilityElement(useLabel).perform(press)
    try await fixture.wait("Applying closes the inline editor") {
      fixture.descendants(of: ShortcutCaptureView.self).isEmpty
    }
    #expect(store.chord(.toggleSidebar) == proposed)
  }

  @Test(.timeLimit(.minutes(1)))
  func returnIsOnlyAProposalUntilUseShortcutIsPressed() async throws {
    let (store, dispose) = try makeStore()
    defer { dispose() }
    let rebound = ShortcutChord("k", command: true)
    try #require(store.assign(rebound, to: .send) == nil)
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    fixture.host.rootView = AnyView(ShortcutsSettingsView(store: store))
    let press = NSSelectorFromString("accessibilityPerformPress")
    try await fixture.wait("Send row is mounted") {
      (try? fixture.accessibilityElement(ShortcutAction.send.title)) != nil
    }
    _ = try fixture.accessibilityElement(ShortcutAction.send.title).perform(press)
    try await fixture.wait("Send recorder has first responder") {
      fixture.window.firstResponder is ShortcutCaptureView
    }
    let recorder = try #require(fixture.window.firstResponder as? ShortcutCaptureView)
    let handleInput = try #require(recorder.onCapture)
    handleInput(.chord(ShortcutChord("return")))
    try await fixture.wait("Return is staged, not applied") {
      (try? fixture.accessibilityElement("Use Shortcut").accessibilityEnabledValue) == true
    }
    #expect(store.chord(.send) == rebound)
    _ = try fixture.accessibilityElement("Use Shortcut").perform(press)
    try await fixture.wait("Return is applied after pressing Use Shortcut") {
      store.chord(.send) == ShortcutChord("return")
    }
  }

  @Test(.timeLimit(.minutes(1)), arguments: [420, 520], ["idle", "conflict", "candidate"])
  func captureNativePane(width: Int, state: String) async throws {
    let (store, dispose) = try makeStore()
    defer { dispose() }
    OffscreenReadingHost.requestAccessibilityTree()
    // Capture the pane's content size, excluding the native title bar.
    let fixture = OffscreenReadingHost(styleMask: [.titled])
    defer { fixture.close() }
    let dark = width == 420
    let appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    fixture.window.appearance = appearance
    fixture.window.setContentSize(NSSize(width: width, height: 620))
    fixture.host.appearance = appearance
    fixture.host.rootView = AnyView(ShortcutsSettingsView(store: store))
    let title = ShortcutAction.toggleSidebar.title
    try await fixture.wait("Settings rows ready for capture") {
      (try? fixture.accessibilityElement(title)) != nil
    }

    func capture(_ state: String) throws {
      let host = fixture.host
      host.layoutSubtreeIfNeeded()
      #expect(host.bounds.width == CGFloat(width))
      #expect(host.bounds.height == 620)
      #expect(fixture.window.isVisible == false)
      #expect(fixture.window.isKeyWindow == false)
      let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: bitmap)
      let png = try #require(bitmap.representation(using: .png, properties: [:]))
      let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        .appendingPathComponent("../../../../.scratch/tmp/ui-validation", isDirectory: true)
        .standardizedFileURL
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      try png.write(to: directory.appendingPathComponent(
        "shortcut-settings-\(width)-\(dark ? "dark" : "light")-\(state).png"))
    }

    if state == "idle" {
      try capture(state)
      return
    }
    _ = try fixture.accessibilityElement(title)
      .perform(NSSelectorFromString("accessibilityPerformPress"))
    try await fixture.wait("Capture area has AppKit focus") {
      fixture.window.firstResponder is ShortcutCaptureView
        && (try? fixture.accessibilityElement("Use Shortcut")) != nil
    }
    let recorder = try #require(fixture.window.firstResponder as? ShortcutCaptureView)
    let handleInput = try #require(recorder.onCapture)
    if state == "conflict" {
      handleInput(.chord(try #require(store.chord(.reload))))
      try await fixture.wait("Conflicting chord rendered") {
        fixture.host.containsStaticText("Already used by \(ShortcutAction.reload.title)")
      }
      #expect(try fixture.accessibilityElement("Use Shortcut").accessibilityEnabledValue == false)
    } else {
      handleInput(.chord(ShortcutChord("s", command: true, option: true)))
      try await fixture.wait("Valid candidate rendered") {
        (try? fixture.accessibilityElement("Use Shortcut").accessibilityEnabledValue) == true
      }
    }
    // Offscreen cacheDisplay can resign first responder. Take exactly one image per host.
    try capture(state)
  }

  private func makeStore() throws -> (ShortcutStore, () -> Void) {
    let suite = "shortcuts-settings-\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: suite))
    return (ShortcutStore(defaults: defaults), { defaults.removePersistentDomain(forName: suite) })
  }

  private func event(
    _ characters: String, _ modifiers: NSEvent.ModifierFlags, _ keyCode: UInt16,
    repeatKey: Bool = false, ignoringModifiers: String? = nil, in window: NSWindow
  ) throws -> NSEvent {
    try #require(NSEvent.keyEvent(
      with: .keyDown, location: .zero, modifierFlags: modifiers, timestamp: 0,
      windowNumber: window.windowNumber, context: nil,
      characters: characters, charactersIgnoringModifiers: ignoringModifiers ?? characters,
      isARepeat: repeatKey, keyCode: keyCode))
  }
}

/// Never ordered or made key. Only the local capture focus guard sees this simulated key status.
private final class RecorderTestWindow: NSWindow {
  var keyStatusForTesting = true
  override var isKeyWindow: Bool { keyStatusForTesting }

  convenience init() {
    self.init(
      contentRect: NSRect(x: 0, y: 0, width: 300, height: 200),
      styleMask: [.titled], backing: .buffered, defer: true)
    isReleasedWhenClosed = false
  }
}

private extension NSObject {
  var accessibilityEnabledValue: Bool? {
    value(forKey: "accessibilityEnabled") as? Bool
  }

  func containsStaticText(_ text: String, depth: Int = 0) -> Bool {
    func read(_ accessor: String) -> Any? {
      let selector = NSSelectorFromString(accessor)
      guard responds(to: selector) else { return nil }
      return perform(selector)?.takeUnretainedValue()
    }
    if ["accessibilityValue", "accessibilityLabel"]
      .contains(where: { (read($0) as? String)?.contains(text) == true }) { return true }
    guard depth < 12 else { return false }
    return ["accessibilityChildrenInNavigationOrder", "accessibilityChildren"]
      .flatMap { read($0) as? [Any] ?? [] }.compactMap { $0 as? NSObject }
      .contains { $0.containsStaticText(text, depth: depth + 1) }
  }
}
