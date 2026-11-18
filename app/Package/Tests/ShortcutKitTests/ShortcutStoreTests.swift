import Foundation
import Observation
@testable import ShortcutKit
import Synchronization
import Testing

@MainActor
struct ShortcutStoreTests {
  @Test(arguments: Array(0..<16))
  func factoryReturnPreservesContextAndModifierFamilies(bits: Int) throws {
    try withDefaults { store, _ in
      let chord = ShortcutChord(
        "return", command: bits & 1 != 0, option: bits & 2 != 0,
        shift: bits & 4 != 0, control: bits & 8 != 0
      )
      let universal = chord.command || chord.control
      #expect(store.matches(chord, action: .send, context: .goal) == (bits == 0))
      #expect(store.matches(chord, action: .newline, context: .goal) == chord.shift)
      #expect(store.matches(chord, action: .send, context: .composer) == !chord.shift)
      #expect(store.matches(chord, action: .newline, context: .composer) == chord.shift)
      #expect(store
        .matches(chord, action: .openCheck, context: .check) == (!chord.shift || universal))
      #expect(store
        .matches(chord, action: .newline, context: .check) == (chord.shift && !universal))
      #expect(store.matches(chord, action: .submitAnswer, context: .answer)
        == (bits == 0 || universal))
      #expect(store
        .matches(chord, action: .newline, context: .answer) == (chord.shift && !universal))
      #expect(store.matches(chord, action: .submitAnswer, context: .other))
      #expect(store.matches(chord, action: .newline, context: .other) == false)
      #expect(store.matches(chord, action: .closeDiagram, context: .diagram) == false)
    }
  }

  @Test func goalAndComposerShareOneSendOverrideButNotTheWholeFactoryFamily() throws {
    try withDefaults { store, defaults in
      let optionReturn = ShortcutChord("return", option: true)
      let returnKey = ShortcutChord("return")
      #expect(!store.matches(optionReturn, action: .send, context: .goal))
      #expect(store.matches(optionReturn, action: .send, context: .composer))
      try #require(store.assign(optionReturn, to: .send) == nil)
      let reopened = ShortcutStore(defaults: defaults)
      for context in [ShortcutContext.goal, .composer] {
        #expect(reopened.matches(optionReturn, action: .send, context: context))
        #expect(!reopened.matches(returnKey, action: .send, context: context))
      }
      try #require(reopened.assign(nil, to: .send) == nil)
      #expect(reopened.effectiveChords(.send, context: .goal).isEmpty)
      #expect(reopened.effectiveChords(.send, context: .composer).isEmpty)
      try #require(reopened.restore(.send) == nil)
      #expect(reopened.effectiveChords(.send, context: .goal) == [returnKey])
      #expect(reopened.matches(optionReturn, action: .send, context: .composer))
    }
  }

  @Test func catalogueMatchesMenuAndSettingsRowsWithoutDuplicateBindings() throws {
    try withDefaults { store, _ in
      #expect(store.chord(.toggleSidebar) == ShortcutChord("s", command: true, control: true))
      #expect(store.chord(.newLearning) == ShortcutChord("n", command: true))
      #expect(store.chord(.openSettings) == ShortcutChord(",", command: true))
      #expect(store.chord(.reload) == ShortcutChord("r", command: true))
      #expect(store.chord(.stop) == ShortcutChord(".", command: true))
      #expect(store.slotLabels(.openCheck).count == 5)
      #expect(store.slotLabels(.submitAnswer).count == 6)
      #expect(store.effectiveChords(.submitAnswer, context: .other).count == 16)
      for context in ShortcutContext.allCases {
        let matches = ShortcutAction.allCases
          .flatMap { store.effectiveChords($0, context: context) }
        #expect(Set(matches).count == matches.count)
      }
    }
  }

  @Test func clearReplaceRestorePreservesIndependentOtherAlternates() throws {
    try withDefaults { store, defaults in
      let bare = ShortcutChord("return")
      let shift = ShortcutChord("return", shift: true)
      let option = ShortcutChord("return", option: true)
      let optionShift = ShortcutChord("return", option: true, shift: true)
      let custom = ShortcutChord("j", command: true)
      #expect(store.assign(custom, to: .submitAnswer) == nil)
      #expect(store.assign(nil, to: .submitAnswer, slot: 5) == nil)
      let reopened = ShortcutStore(defaults: defaults)
      #expect(reopened.isCustomized(.submitAnswer))
      #expect(reopened.isCustomized(.submitAnswer, slot: 5))
      #expect(reopened.chord(.submitAnswer, slot: 5) == nil)
      #expect(reopened.matches(custom, action: .submitAnswer, context: .answer))
      #expect(reopened.matches(custom, action: .submitAnswer, context: .other))
      for retired in [bare, shift, option, optionShift] {
        #expect(reopened.matches(retired, action: .submitAnswer, context: .other) == false)
      }
      #expect(reopened.matches(ShortcutChord("return", command: true), action: .submitAnswer,
                               context: .other))
      #expect(reopened.restore(.submitAnswer, slot: 5) == nil)
      #expect(reopened.assign(custom, to: .submitAnswer, slot: 5)?
        .contains("Submit Answer") == true)
      #expect(reopened.restore(.submitAnswer) == nil)
      #expect(reopened.assign(custom, to: .submitAnswer, slot: 5) == nil)
      #expect(reopened.matches(custom, action: .submitAnswer, context: .other))
      #expect(reopened.matches(custom, action: .submitAnswer, context: .answer) == false)
      #expect(reopened.restore(.submitAnswer, slot: 5) == nil)
      #expect(ShortcutStore(defaults: defaults).effectiveChords(.submitAnswer, context: .other)
        .count == 16)
    }
  }

  @Test func exactAssignmentsDoNotInheritFamilyEvenWhenRepresentativeIsUnchanged() throws {
    try withDefaults { store, _ in
      let combo = ShortcutChord("return", command: true, option: true, control: true)
      let command = ShortcutChord("return", command: true)
      let control = ShortcutChord("return", control: true)
      #expect(store.matches(combo, action: .openCheck, context: .check))
      #expect(store.assign(command, to: .openCheck, slot: 1) == nil)
      #expect(store.isCustomized(.openCheck, slot: 1))
      #expect(store.matches(combo, action: .openCheck, context: .check) == false)
      #expect(store.matches(command, action: .openCheck, context: .check))
      #expect(store.matches(control, action: .openCheck, context: .check))
      #expect(store.restore(.openCheck, slot: 1) == nil)
      #expect(store.matches(combo, action: .openCheck, context: .check))
      #expect(store.isCustomized(.openCheck, slot: 1) == false)
    }
  }

  @Test func rejectsOverlappingActionsButAllowsDisjointScopes() throws {
    try withDefaults { store, _ in
      let chord = ShortcutChord("j", command: true)
      #expect(store.problem(ShortcutChord("r", command: true), for: .toggleSidebar)?
        .contains("Reload Saved Learning") == true)
      #expect(store.assign(chord, to: .send) == nil)
      #expect(store.assign(chord, to: .submitAnswer) == nil)
      #expect(store.assign(chord, to: .openCheck) == nil)
      #expect(store.assign(chord, to: .closeDiagram) == nil)
      #expect(store.problem(chord, for: .newline)?.contains("Send") == true)
      #expect(store.assign(chord, to: .toggleSidebar)?.contains("Send") == true)
      #expect(store.chord(.toggleSidebar) == ShortcutChord("s", command: true, control: true))

      let hiddenOther = ShortcutChord("return", command: true, option: true, control: true)
      #expect(store.problem(hiddenOther, for: .toggleSidebar)?.contains("Submit Answer") == true)
      #expect(store.problem(hiddenOther, for: .submitAnswer, slot: 2)?
        .contains("Command alternate") == true)
      #expect(store.assign(ShortcutChord("return", shift: true), to: .submitAnswer)?
        .contains("Insert Line Break") == true)
    }
  }

  @Test func restoreChecksTheWholeFactoryFamilyBeforeDiscardingAClear() throws {
    try withDefaults { store, defaults in
      let hiddenSend = ShortcutChord("return", option: true)
      try #require(store.assign(nil, to: .send) == nil)
      // Newline also applies to the collapsed check, where Option-Return opens the check.
      #expect(store.problem(hiddenSend, for: .newline)?.contains("Open Waiting Check") == true)
      try #require(store.assign(nil, to: .openCheck) == nil)
      try #require(store.assign(hiddenSend, to: .newline) == nil)
      #expect(store.restore(.send)?.contains("Insert Line Break") == true)
      #expect(store.chord(.send) == nil)
      #expect(ShortcutStore(defaults: defaults).chord(.send) == nil)
      #expect(store.restore(.newline) == nil)
      #expect(store.restore(.send) == nil)
      #expect(store.matches(hiddenSend, action: .send, context: .composer))
    }
  }

  @Test(arguments: [
    ShortcutChord("up", command: true), ShortcutChord("down", command: true),
    ShortcutChord("tab", shift: true),
    ShortcutChord("space", command: true), ShortcutChord("escape"),
    ShortcutChord("delete", control: true), ShortcutChord("k", option: true),
    ShortcutChord("a"), ShortcutChord("v", command: true, option: true, shift: true),
    ShortcutChord("f", command: true, control: true), ShortcutChord("q", command: true),
    ShortcutChord("w", command: true), ShortcutChord("5", command: true, shift: true),
    ShortcutChord("z", command: true, shift: true), ShortcutChord(
      "d",
      command: true,
      control: true
    ),
    ShortcutChord("\\", command: true, shift: true), ShortcutChord("?", command: true),
    ShortcutChord("é", command: true), ShortcutChord("abc", command: true),
  ])
  func rejectsStandardNavigationEditingAndUnsupportedChords(chord: ShortcutChord) throws {
    try withDefaults { store, _ in
      for action in ShortcutAction.allCases {
        #expect(store.problem(chord, for: action) != nil)
      }
    }
  }

  @Test func optionWithPrintableCanBindNativelyButNotAcrossTheWebKitOtherField() throws {
    try withDefaults { store, _ in
      let printable = ShortcutChord("j", command: true, option: true)
      #expect(store.assign(printable, to: .send) == nil)
      for slot in store.slotLabels(.submitAnswer).indices {
        #expect(store.problem(printable, for: .submitAnswer, slot: slot)?
          .contains("Other answer") == true)
      }
      #expect(store
        .assign(ShortcutChord("s", command: true, option: true), to: .toggleSidebar) == nil)
      let modifiedReturn = ShortcutChord("return", option: true, shift: true)
      #expect(store.assign(modifiedReturn, to: .submitAnswer, slot: 5) == nil)
      #expect(store.matches(modifiedReturn, action: .submitAnswer, context: .other))
    }
  }

  @Test func diagramEscapeRemainsFixedAndCustomAlternateCanClearAndRestore() throws {
    try withDefaults { store, _ in
      let escape = ShortcutChord("escape")
      let alternate = ShortcutChord("return", command: true)
      #expect(store.chord(.closeDiagram) == nil)
      #expect(store.problem(ShortcutChord("return"), for: .closeDiagram) != nil)
      #expect(store.assign(alternate, to: .closeDiagram) == nil)
      #expect(store.effectiveChords(.closeDiagram, context: .diagram) == [escape, alternate])
      #expect(store.effectiveChords(.closeDiagram, context: .answer).isEmpty)
      #expect(store.assign(nil, to: .closeDiagram) == nil)
      #expect(store.effectiveChords(.closeDiagram, context: .diagram) == [escape])
      #expect(store.restore(.closeDiagram) == nil)
      #expect(store.isCustomized(.closeDiagram) == false)
    }
  }

  @Test func rejectsInvalidSlotWithoutMutatingOtherBindings() throws {
    try withDefaults { store, _ in
      #expect(store.chord(.send, slot: -1) == nil)
      #expect(store.isCustomized(.send, slot: 1) == false)
      #expect(store.assign(nil, to: .send, slot: 1) != nil)
      #expect(store.restore(.closeDiagram, slot: 1) != nil)
      #expect(store.problem(ShortcutChord("return"), for: .send, slot: 1) != nil)
      #expect(store.chord(.send) == ShortcutChord("return"))
    }
  }

  @Test func effectiveChordsTracksLiveChangesThroughObservation() throws {
    try withDefaults { store, _ in
      let changes = Mutex(0)
      let initial = withObservationTracking {
        store.effectiveChords(.submitAnswer, context: .other)
      } onChange: {
        changes.withLock { $0 += 1 }
      }
      #expect(initial.count == 16)
      #expect(store.assign(nil, to: .submitAnswer) == nil)
      #expect(changes.withLock { $0 } == 1)
      #expect(store.effectiveChords(.submitAnswer, context: .other).count == 14)
    }
  }

  @Test func menuReplacementCanUseAClearedDefaultAndSurviveReload() throws {
    try withDefaults { store, defaults in
      let reload = ShortcutChord("r", command: true)
      #expect(store.assign(nil, to: .reload) == nil)
      #expect(store.assign(reload, to: .toggleSidebar) == nil)
      let reopened = ShortcutStore(defaults: defaults)
      #expect(reopened.chord(.toggleSidebar) == reload)
      #expect(reopened.chord(.reload) == nil)
      #expect(reopened.keyboardShortcut(.reload) == nil)
      #expect(reopened.restore(.reload)?.contains("Toggle Sidebar") == true)
      #expect(reopened.restore(.toggleSidebar) == nil)
      #expect(reopened.restore(.reload) == nil)
      #expect(defaults.object(forKey: ShortcutStore.preferenceKey) == nil)
    }
  }

  @Test(arguments: [
    #"{"key":"r","command":true,"option":false,"shift":false,"control":false}"#, // taken
    #"{"key":"q","command":true,"option":false,"shift":false,"control":false}"#, // reserved
    #"{"key":"k","command":false,"option":false,"shift":false,"control":false}"#, // plain typing
    #"{"key":"J","command":true,"option":false,"shift":false,"control":false}"#, // not canonical
    #"{"key":"é","command":true,"option":false,"shift":false,"control":false}"#,
    #"{"key":"k","command":true,"option":false,"shift":false}"#,
    #"{"key":"k","command":1,"option":false,"shift":false,"control":false}"#,
  ])
  func invalidOverridesRestoreTheWholeFactorySnapshot(entry: String) throws {
    try withDefaults { _, defaults in
      let json = #"{"version":1,"overrides":{"newLearning.primary":\#(entry),"send.primary":null}}"#
      defaults.set(Data(json.utf8), forKey: ShortcutStore.preferenceKey)
      let reopened = ShortcutStore(defaults: defaults)
      #expect(reopened.chord(.newLearning) == ShortcutChord("n", command: true))
      #expect(reopened.chord(.send) == ShortcutChord("return"))
      #expect(reopened.isCustomized(.send) == false)
    }
  }

  @Test(arguments: [
    "corrupt",
    #"{"version":2,"overrides":{"send.primary":null}}"#,
    #"{"version":1,"overrides":{"send.primary":null,"obsolete.primary":null}}"#,
    #"{"version":1,"overrides":{"send.primary":null,"send.99":null}}"#,
  ])
  func malformedVersionOrUnknownSlotFallsBackWithoutRewritingData(json: String) throws {
    try withDefaults { _, defaults in
      let data = Data(json.utf8)
      defaults.set(data, forKey: ShortcutStore.preferenceKey)
      let reopened = ShortcutStore(defaults: defaults)
      #expect(reopened.chord(.send) == ShortcutChord("return"))
      #expect(defaults.data(forKey: ShortcutStore.preferenceKey) == data)
    }
  }

  private func withDefaults(_ test: (ShortcutStore, UserDefaults) throws -> Void) throws {
    let name = "ShortcutStoreTests.\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    try test(ShortcutStore(defaults: defaults), defaults)
  }
}
