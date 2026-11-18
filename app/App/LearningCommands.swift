import AppKit
import Session
import ShortcutKit
import SwiftUI

struct LearningCommands: Commands {
  private let newLearningShortcut: KeyboardShortcut?
  private let toggleSidebarShortcut: KeyboardShortcut?
  private let settingsShortcut: KeyboardShortcut?
  private let reloadShortcut: KeyboardShortcut?
  private let stopShortcut: KeyboardShortcut?

  @Environment(\.openWindow) private var openWindow
  @FocusedValue(\.learningSessionCommands) private var session
  @FocusedValue(\.reloadSavedLearning) private var reload
  @FocusedValue(\.learningSidebar) private var sidebar

  // Read in App.body so that editing the shared store invalidates the scene's command values.
  init(shortcuts: ShortcutStore) {
    newLearningShortcut = shortcuts.keyboardShortcut(.newLearning)
    toggleSidebarShortcut = shortcuts.keyboardShortcut(.toggleSidebar)
    settingsShortcut = shortcuts.keyboardShortcut(.openSettings)
    reloadShortcut = shortcuts.keyboardShortcut(.reload)
    stopShortcut = shortcuts.keyboardShortcut(.stop)
  }

  var body: some Commands {
    CommandGroup(replacing: .appSettings) {
      SettingsLink { Text("Settings…") }
        .keyboardShortcut(settingsShortcut)
    }
    CommandGroup(replacing: .newItem) {
      Button("New Learning") {
        if !hasModalWindow { openWindow(id: "learning") }
      }
      .keyboardShortcut(newLearningShortcut)
    }
    // The adjacent system group also contributes Full Screen; don't replace it.
    CommandGroup(after: .sidebar) {
      Button(sidebar?.shown == true ? "Hide Sidebar" : "Show Sidebar") {
        if !hasModalWindow { sidebar?.toggle() }
      }
      .keyboardShortcut(toggleSidebarShortcut)
      .disabled(sidebar == nil)
    }
    CommandMenu("Learning") {
      Button("Reload Saved Learning") {
        if !hasModalWindow { reload?.perform() }
      }
      .keyboardShortcut(reloadShortcut)
      .disabled(reload?.enabled != true)
      Divider()
      Button("Stop") {
        if !hasModalWindow { session?.stop() }
      }
      .keyboardShortcut(stopShortcut)
      .disabled(session?.canStop != true)
      Button("Continue Stopped Reply") {
        if !hasModalWindow { session?.continueStoppedReply() }
      }
      .disabled(session?.canContinueStoppedReply != true)
    }
    CommandGroup(replacing: .help) {
      Button("How the tutor works") { openWindow(id: "tutor-help") }
    }
  }

  // Menu enablement uses focused scene values. Recheck modal state at dispatch so a
  // sheet appearing after menu validation cannot run a command in the lesson behind it.
  private var hasModalWindow: Bool {
    let application = NSApplication.shared
    let window = application.keyWindow ?? application.mainWindow
    return application.modalWindow != nil || window?.sheetParent != nil
      || window?.attachedSheet != nil
  }
}

struct LearningSidebarAction {
  let shown: Bool
  let toggle: @MainActor () -> Void
}

private struct LearningSidebarKey: FocusedValueKey {
  typealias Value = LearningSidebarAction
}

struct ReloadSavedLearningAction {
  let enabled: Bool
  let perform: @MainActor () -> Void
}

private struct ReloadSavedLearningKey: FocusedValueKey {
  typealias Value = ReloadSavedLearningAction
}

extension FocusedValues {
  var learningSidebar: LearningSidebarAction? {
    get { self[LearningSidebarKey.self] }
    set { self[LearningSidebarKey.self] = newValue }
  }

  var reloadSavedLearning: ReloadSavedLearningAction? {
    get { self[ReloadSavedLearningKey.self] }
    set { self[ReloadSavedLearningKey.self] = newValue }
  }
}
