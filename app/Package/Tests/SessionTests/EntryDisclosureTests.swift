import AppKit
import Connection
import SwiftUI
import Testing

@testable import Session

/// Production disclosures and label actions in an unordered window: no desktop input or focus.
/// The coordinator checks literal pointer clicks separately in a background faux instance.
@Suite(.serialized)
@MainActor
struct EntryDisclosureTests {
  @Test(arguments: [LearningIntroductionView.disclosureTitle, SavedLearningView.disclosureTitle])
  func labelActionTogglesItsExpansionBinding(_ label: String) async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    var expanded = false
    let binding = Binding(get: { expanded }, set: { expanded = $0 })
    // Host the production label before the parent hides its duplicate AX/focus stop.
    // Pressing this button exercises the label's action, rather than the chevron's action.
    fixture.host.rootView = label == LearningIntroductionView.disclosureTitle
      ? AnyView(LearningIntroductionView.disclosureLabel(isExpanded: binding))
      : AnyView(SavedLearningView.disclosureLabel(isExpanded: binding))
    try await fixture.wait("Pressable label \(label)") {
      (try? fixture.accessibilityElement(label)) != nil
    }
    let button = try fixture.accessibilityElement(label)
    #expect(button.value(forKey: "accessibilityRole") as? String == "AXButton")
    let frame = try #require(button.value(forKey: "accessibilityFrame") as? NSRect)
    #expect(abs(frame.width - fixture.host.bounds.width) < 1,
            "The button covers the label row's trailing space as well as its text")
    _ = button.perform(NSSelectorFromString("accessibilityPerformPress"))
    #expect(expanded)
    _ = button.perform(NSSelectorFromString("accessibilityPerformPress"))
    #expect(expanded == false)
  }

  @Test(arguments: [LearningIntroductionView.disclosureTitle, SavedLearningView.disclosureTitle])
  func nativeDisclosureStartsClosedAndExposesItsExpansionState(_ label: String) async throws {
    OffscreenReadingHost.requestAccessibilityTree()
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    if label == LearningIntroductionView.disclosureTitle {
      let entry = LabEntryModel(
        transport: EntryBackend().transport,
        persistence: .init(read: { _ in .init() }, write: { _, _ in }), open: { _ in }
      )
      fixture.host.rootView = AnyView(LearningIntroductionView(model: entry, send: {}))
    } else {
      fixture.host.rootView = AnyView(SavedLearningView(
        catalog: .init(storeID: String(repeating: "a", count: 64), mechanics: .recall,
                       labs: [.init(
                         id: "cache",
                         name: "Cache",
                         goal: "Cache misses",
                         sessions: []
                       )]),
        resume: { _ in }, select: { _ in }
      ))
    }
    try await fixture.wait("Native disclosure \(label)") {
      (try? fixture.accessibilityElement(label)) != nil
    }
    func disclosure() throws -> NSObject { try fixture.accessibilityElement(label) }
    func expanded() throws -> Bool? {
      // Native AXDisclosureTriangle reports collapsed/expanded through AXValue (0/1).
      try disclosure().value(forKey: "accessibilityValue") as? Bool
    }
    func expectOneNativeDisclosure() {
      var seen = Set<ObjectIdentifier>()
      func collect(_ element: NSObject) -> [NSObject] {
        guard seen.insert(ObjectIdentifier(element)).inserted else { return [] }
        let matches = element
          .value(forKey: "accessibilityLabel") as? String == label ? [element] : []
        let children = ["accessibilityChildrenInNavigationOrder", "accessibilityChildren"]
          .flatMap { element.value(forKey: $0) as? [Any] ?? [] }
          .compactMap { $0 as? NSObject }
        return matches + children.flatMap(collect)
      }
      let matches = collect(fixture.host)
      let roles = matches.compactMap { $0.value(forKey: "accessibilityRole") as? String }
      #expect(matches.count == 1, "One title exposes exactly one control; roles: \(roles)")
      #expect(roles == ["AXDisclosureTriangle"], "No duplicate label AXButton is exposed")
    }
    expectOneNativeDisclosure()
    #expect(try disclosure()
      .value(forKey: "accessibilityRole") as? String == "AXDisclosureTriangle")
    #expect(try expanded() == false, "Disclosures start closed and expose their expansion state")
    _ = try disclosure().perform(NSSelectorFromString("accessibilityPerformPress"))
    try await fixture.wait("AX press expands \(label)") { (try? expanded()) == true }
    _ = try disclosure().perform(NSSelectorFromString("accessibilityPerformPress"))
    try await fixture.wait("AX press collapses \(label)") { (try? expanded()) == false }
    #expect(try expanded() == false)
  }
}
