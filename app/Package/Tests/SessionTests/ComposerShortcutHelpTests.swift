import Foundation
import ShortcutKit
import Testing

@testable import Session

@MainActor
struct ComposerShortcutHelpTests {
  @Test func hintsUseTheCurrentBindingsAndOmitClearedOnes() throws {
    let suite = "learning-harness-composer-help-\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let shortcuts = ShortcutStore(defaults: defaults)
    #expect(shortcuts
      .composerHelp("Start learning") == "Start learning (Return). ⇧Return inserts a new line.")

    try #require(shortcuts.assign(ShortcutChord("j", command: true), to: .send) == nil)
    try #require(shortcuts.assign(ShortcutChord("return"), to: .newline) != nil)
    try #require(shortcuts.assign(nil, to: .newline) == nil)
    #expect(shortcuts.composerHelp("Send message") == "Send message (⌘J).")
    #expect(shortcuts.composerHelp("Queue message") == "Queue message (⌘J).")
    #expect(shortcuts.composerHelp("Submit thinking") == "Submit thinking (⌘J).")

    try #require(shortcuts.assign(nil, to: .send) == nil)
    try #require(shortcuts.assign(nil, to: .stop) == nil)
    #expect(shortcuts.composerHelp("Send message") == "Send message.")
    #expect(shortcuts.composerHelp("Stop", action: .stop) == "Stop.")
  }
}
