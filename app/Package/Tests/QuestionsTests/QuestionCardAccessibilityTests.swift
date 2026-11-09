import AppKit
import SwiftUI
import Testing
import WebKit

@testable import Questions

@Suite(.serialized)
@MainActor
struct QuestionCardAccessibilityTests {
  @Test(.timeLimit(.minutes(1)))
  func multiSelectDontKnowHasItsOwnLabelAndSelectionState() async throws {
    _ = NSApplication.shared.perform(
      NSSelectorFromString("accessibilitySetValue:forAttribute:"),
      with: NSNumber(value: true), with: "AXEnhancedUserInterface" as NSString
    )
    let card = QuestionCard(
      id: CardID("p"), content: .probe(
        text: "Which requests share a fetch?", details: nil,
        options: [.init(value: "a", markdown: "Concurrent misses", description: nil)],
        multiSelect: true
      ), restored: nil
    )
    card.toggle("a")
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 600, height: 700),
      styleMask: [.titled], backing: .buffered, defer: true
    )
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: QuestionCardView(card: card) { _ in })
    window.contentView = host
    defer {
      func stopWebViews(_ view: NSView) {
        (view as? WKWebView)?.stopLoading()
        view.subviews.forEach(stopWebViews)
      }
      stopWebViews(host)
      window.contentView = nil
      window.close()
    }
    func attribute(_ node: NSObject, _ key: String) -> Any? {
      node.responds(to: NSSelectorFromString(key)) ? node.value(forKey: key) : nil
    }
    func nodes(_ node: NSObject, depth: Int = 0) -> [NSObject] {
      guard depth < 12 else { return [] }
      guard node.responds(to: NSSelectorFromString("accessibilityChildrenInNavigationOrder"))
      else { return [node] }
      return [node] + (node.value(forKey: "accessibilityChildrenInNavigationOrder") as? [NSObject]
        ?? []).flatMap { nodes($0, depth: depth + 1) }
    }
    let deadline = ContinuousClock.now + .seconds(8)
    var group: NSObject?
    while group == nil, ContinuousClock.now < deadline {
      host.layoutSubtreeIfNeeded()
      group = nodes(host).first {
        attribute($0, "accessibilityRole") as? String == "AXRadioGroup"
          && attribute($0, "accessibilityLabel") as? String == "I don't know"
      }
      if group == nil { try await Task.sleep(for: .milliseconds(10)) }
    }
    let control = try #require(group, "The lone radio group is labelled I don't know")
    #expect(control.value(forKey: "accessibilityValue") as? String == "Not selected")
    let radio = try #require(nodes(control).first {
      attribute($0, "accessibilityRole") as? String == "AXRadioButton"
    })
    #expect(radio.value(forKey: "accessibilityValue") as? Int == 0)
    _ = radio.perform(NSSelectorFromString("accessibilityPerformPress"))
    #expect(card.draft.dontKnow)
    #expect(card.draft.selected.isEmpty)
    host.layoutSubtreeIfNeeded()
    #expect(radio.value(forKey: "accessibilityValue") as? Int == 1)
    #expect(control.value(forKey: "accessibilityValue") as? String == "Selected")
    card.toggle("a")
    host.layoutSubtreeIfNeeded()
    #expect(radio.value(forKey: "accessibilityValue") as? Int == 0)
    #expect(control.value(forKey: "accessibilityValue") as? String == "Not selected")
  }
}
