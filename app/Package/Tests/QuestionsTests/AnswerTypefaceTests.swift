import AppKit
import Foundation
import SwiftUI
import Testing
import Vision
import WebKit

@testable import Questions
@testable import WebKitTestSupport

/// What the learner answers with is system sans, like the native "I don't know" row; what
/// they read (stems, prose) stays in the reading serif (owner, 2026-11-08, `decisions.md` §16).
@Suite(.serialized)
@MainActor
struct AnswerTypefaceTests {
  /// Plain words whose native and web widths are compared: the same family and size draw
  /// the same advance widths, and the reading serif's differ by several points.
  nonisolated static let plain = "Every later request waits"
  nonisolated static let stem = "Which request should wait for the first fetch?"
  nonisolated static let options = [
    CardOption(value: "a", markdown: plain, description: "Only the **first** caller fetches."),
    CardOption(value: "b", markdown: "Each calls `fetch()` with $x^2$ retries", description: nil),
  ]
  nonisolated static let sans = "system-ui, sans-serif"

  /// The native "I don't know" row's width for `plain`, in points.
  static var nativeWidth: Double {
    Double((plain as NSString).size(withAttributes: [
      .font: NSFont.systemFont(ofSize: QuestionCardView.answerTextSize),
    ]).width)
  }

  /// Compare the actual native labels, including the radio indicator's leading inset. A
  /// default 13 pt Button is smaller and starts to the left of the 16 pt choice-row label.
  @Test(.timeLimit(.minutes(2)), arguments: [480.0, 980.0],
        [NSAppearance.Name.aqua, .darkAqua])
  func multiSelectDontKnowMatchesTheSingleSelectRow(
    width: Double, appearance: NSAppearance.Name
  ) async throws {
    func label(multi: Bool) async throws -> CGRect {
      let card = QuestionCard(
        id: CardID("p"), content: .probe(text: Self.stem, details: nil,
                                         options: Self.options, multiSelect: multi), restored: nil)
      let window = NSWindow(
        contentRect: NSRect(x: 0, y: 0, width: width, height: 700),
        styleMask: [.titled], backing: .buffered, defer: true)
      window.isReleasedWhenClosed = false
      let host = NSHostingView(rootView: QuestionCardView(card: card) { _ in }
        .padding(28).frame(maxHeight: .infinity, alignment: .top)
        .background(Color(nsColor: .textBackgroundColor)))
      host.appearance = NSAppearance(named: appearance)
      host.frame = window.contentRect(forFrameRect: window.frame)
      window.contentView = host
      defer {
        for web in webViews(in: host) { web.stopLoading() }
        window.contentView = nil
        window.close()
      }
      let deadline = ContinuousClock.now + .seconds(10)
      while ContinuousClock.now < deadline {
        host.layoutSubtreeIfNeeded()
        CATransaction.flush()
        let fragments = webViews(in: host)
        // A recognizable first frame can still be mostly transparent. Compare the settled
        // native labels, not OCR's different estimates for two arbitrary arrival frames.
        guard fragments.count == 4, fragments.allSatisfy(fullyArrived) else {
          try await Task.sleep(for: .milliseconds(50))
          continue
        }
        let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
        host.cacheDisplay(in: host.bounds, to: bitmap)
        let observations = try await recognizeText(in: #require(bitmap.cgImage))
        for observation in observations {
          guard let text = observation.topCandidates(1).first,
                let range = text.string.range(of: "I don't know"),
                let box = text.boundingBox(for: range)
          else { continue }
          return try textInkBounds(in: bitmap, near: box.boundingBox.cgRect,
                                   pointSize: host.bounds.size)
        }
        throw WebKitWaitFailed(description: "Native I don't know label absent from settled capture")
      }
      throw WebKitWaitFailed(description: "Native answer rows did not finish their arrival")
    }
    let single = try await label(multi: false)
    let multi = try await label(multi: true)
    // Vision locates the text, but its bounds differ even for pixel-identical labels.
    // Measure the actual ink: the old 13 pt label is about 16 pt narrower than the 16 pt one.
    #expect(abs(single.width - multi.width) < 5, "single \(single), multi \(multi)")
    #expect(abs(single.minX - multi.minX) < 5, "single \(single), multi \(multi)")
  }

  @Test(.timeLimit(.minutes(1)), arguments: [
    CardContent.probe(text: stem, details: nil, options: options, multiSelect: false),
    .probe(text: stem, details: nil, options: options, multiSelect: true),
    .ask(text: stem, details: nil, options: options, multiSelect: false),
  ], [NSAppearance.Name.aqua, .darkAqua])
  func liveOptionsShareTheNativeSansWhileTheStemStaysSerif(
    content: CardContent, appearance: NSAppearance.Name
  ) async throws {
    let card = QuestionCard(id: CardID("c"), content: content, restored: nil)
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 600, height: 700),
      styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: QuestionCardView(card: card) { _ in })
    host.appearance = NSAppearance(named: appearance)
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer {
      for web in webViews(in: host) { web.stopLoading() }
      window.contentView = nil
      window.close()
    }

    // Stem, two option labels and one description.
    var styles: [[String: Any]] = []
    let deadline = ContinuousClock.now + .seconds(20)
    while ContinuousClock.now < deadline {
      host.layoutSubtreeIfNeeded()
      styles = []
      for web in webViews(in: host) {
        let value = try? await web.boundedJavaScript(
          #"""
          const node = document.querySelector('#content .lesson-markdown');
          if (!node || !node.textContent) return null;
          await document.fonts.ready;
          const style = getComputedStyle(node.querySelector('p') ?? node);
          const range = document.createRange();
          range.selectNodeContents(node.querySelector('p') ?? node);
          return {text: node.textContent, family: style.fontFamily, size: style.fontSize,
                  line: style.lineHeight, width: range.getBoundingClientRect().width};
          """#)
        if let style = value as? [String: Any] { styles.append(style) }
      }
      if styles.count == 4 { break }
      try await Task.sleep(for: .milliseconds(50))
    }
    try #require(styles.count == 4, "rendered fragments: \(styles)")
    func style(_ prefix: String) throws -> [String: Any] {
      try #require(styles.first { ($0["text"] as? String)?.hasPrefix(prefix) == true })
    }
    let stem = try style("Which request")
    #expect((stem["family"] as? String)?.hasPrefix("ui-serif") == true)
    for prefix in [Self.plain, "Each calls", "Only the"] {
      let option = try style(prefix)
      #expect(option["family"] as? String == Self.sans, "\(prefix)")
      #expect(option["size"] as? String == "16px", "\(prefix)")
      #expect(option["line"] as? String == "24px", "\(prefix)")
    }
    let width = try #require(try style(Self.plain)["width"] as? Double)
    #expect(abs(width - Self.nativeWidth) < 1, "web \(width) vs native \(Self.nativeWidth)")
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [480, 980])
  func answeredOptionsShareTheNativeSansWhileTheStemStaysSerif(
    dark: Bool, width: Int
  ) async throws {
    let probe = QuestionCard(
      id: CardID("p"),
      content: .probe(text: Self.stem, details: nil, options: Self.options, multiSelect: false),
      restored: .probe(
        selected: ["a", "b"],
        dontKnow: false,
        correct: true,
        correctValues: ["a", "b"],
        explanation: "One fetch serves them all.",
        confidence: 80,
        thinking: nil))
    let ask = QuestionCard(
      id: CardID("q"),
      content: .ask(text: Self.stem, details: nil, options: Self.options, multiSelect: true),
      restored: .ask(selected: ["a", "b"], text: nil, other: "Neither", thinking: nil))
    let sections = try [probe, ask].map { try #require($0.documentSection(id: $0.id.value)) }
    let payload = String(decoding: try JSONEncoder().encode(sections), as: UTF8.self)

    let page = OffscreenWebPage()
    page.view.frame.size.width = CGFloat(width)
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      window.renderConversation(JSON.parse(payload), 'answers', 1);
      await document.fonts.ready;
      const content = document.querySelector('#content');
      content.querySelector('details').open = true;
      const family = node => getComputedStyle(node).fontFamily;
      const rows = [...content.querySelectorAll('.lesson-option .option-content p')];
      const plain = rows.find(node => node.textContent === text);
      const range = document.createRange();
      range.selectNodeContents(plain);
      return {
        stems: [...content.querySelectorAll('.lesson-review > .lesson-markdown p')].map(family),
        options: rows.map(family),
        sizes: [...content.querySelectorAll('.option-content > .lesson-markdown:first-child p')]
          .map(node => [getComputedStyle(node).fontSize, getComputedStyle(node).lineHeight]),
        dontKnowOther: [...content.querySelectorAll('.lesson-response .lesson-plain')].map(family),
        why: [...content.querySelectorAll('details > .lesson-markdown p')].map(family),
        width: range.getBoundingClientRect().width
      };
      """#, arguments: ["payload": payload, "text": Self.plain], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    let stems = try #require(values["stems"] as? [String])
    #expect(stems.count == 2)
    for font in stems { #expect(font.hasPrefix("ui-serif"), "stem: \(font)") }
    // Two cards × (two labels + one description).
    let options = try #require(values["options"] as? [String])
    #expect(options.count == 6)
    for font in options { #expect(font == Self.sans, "option: \(font)") }
    let sizes = try #require(values["sizes"] as? [[String]])
    #expect(sizes.count == 4)
    for size in sizes { #expect(size == ["16px", "24px"]) }
    #expect(values["dontKnowOther"] as? [String] == [Self.sans])
    // Repeated option labels keep their answer face; the explanation keeps its reading face.
    let why = try #require(values["why"] as? [String])
    try #require(why.count == 3)
    #expect(Array(why.prefix(2)) == [Self.sans, Self.sans])
    #expect(why[2].hasPrefix("ui-serif"))
    let measured = try #require(values["width"] as? Double)
    #expect(abs(measured - Self.nativeWidth) < 1, "web \(measured) vs native \(Self.nativeWidth)")
  }

  private func fullyArrived(_ view: NSView) -> Bool {
    guard !view.isHiddenOrHasHiddenAncestor, let first = view.layer else { return false }
    var opacity: Float = 1
    var ancestor: CALayer? = first
    while let layer = ancestor {
      opacity *= (layer.presentation() ?? layer).opacity
      ancestor = layer.superlayer
    }
    return opacity > 0.999
  }

  private func webViews(in view: NSView) -> [WKWebView] {
    (view as? WKWebView).map { [$0] } ?? view.subviews.flatMap(webViews)
  }
}
