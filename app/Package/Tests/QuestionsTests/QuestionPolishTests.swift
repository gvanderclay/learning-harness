import AppKit
import SwiftUI
import Testing
import Vision
import WebKit

@testable import WebKitTestSupport

@testable import Questions

@Suite(.serialized)
@MainActor
struct QuestionPolishTests {
  @Test func changingFragmentSurfaceKeepsItsDOMAndGeometry() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.run(
      """
      window.renderLesson("An **answer**", "answer");
      const root = document.documentElement;
      const initial = getComputedStyle(root).backgroundColor;
      const node = document.querySelector("#content > div");
      const height = window.measureLesson();
      window.setLessonSurface("rgb(242, 242, 242)");
      const selected = getComputedStyle(root).backgroundColor;
      const sameNode = node === document.querySelector("#content > div");
      const sameHeight = height === window.measureLesson();
      window.setLessonSurface("");
      const restored = getComputedStyle(root).backgroundColor;
      window.renderLesson("Reading prose");
      window.setLessonSurface("rgb(242, 242, 242)");
      return {initial, selected, restored, readingDefault: root.style.backgroundColor === "",
              sameNode, sameHeight};
      """)
    #expect(result["selected"] as? String == "rgb(242, 242, 242)")
    #expect(result["restored"] as? String == result["initial"] as? String)
    #expect(result["sameNode"] as? Bool == true)
    #expect(result["sameHeight"] as? Bool == true)
    #expect(result["readingDefault"] as? Bool == true)
  }

  @Test(.timeLimit(.minutes(2)), arguments: [480.0, 980.0],
        [NSAppearance.Name.aqua, .darkAqua])
  func selectedChoiceUsesFullWidthNeutralSurface(
    width: Double, appearance: NSAppearance.Name
  ) async throws {
    let card = QuestionCard(
      id: CardID("surface"), content: .probe(
        text: "Which request fetches?", details: nil,
        options: [.init(value: "a", markdown: "First caller fetches", description: nil),
                  .init(value: "b", markdown: "Every caller fetches", description: nil)],
        multiSelect: false), restored: nil)
    card.toggle("a")
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: width, height: 650),
                          styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: QuestionCardView(card: card) { _ in }
      .padding(28).frame(maxHeight: .infinity, alignment: .top)
      .background(Color(nsColor: .textBackgroundColor)))
    host.appearance = NSAppearance(named: appearance)
    host.frame = window.contentRect(forFrameRect: window.frame)
    window.contentView = host
    defer {
      func stop(_ view: NSView) {
        (view as? WKWebView)?.stopLoading()
        view.subviews.forEach(stop)
      }
      stop(host)
      window.contentView = nil
      window.close()
    }
    func fragments(_ view: NSView) -> [WKWebView] {
      ((view as? WKWebView).map { [$0] } ?? []) + view.subviews.flatMap(fragments)
    }
    func fullyArrived(_ view: NSView) -> Bool {
      guard let first = view.layer else { return false }
      var opacity: Float = 1
      var ancestor: CALayer? = first
      while let layer = ancestor {
        opacity *= (layer.presentation() ?? layer).opacity
        ancestor = layer.superlayer
      }
      return opacity > 0.999
    }
    let deadline = ContinuousClock.now + .seconds(20)
    var captured: NSBitmapImageRep?
    var choice: CGRect?
    while ContinuousClock.now < deadline {
      host.layoutSubtreeIfNeeded()
      CATransaction.flush()
      let rich = fragments(host)
      // Surface/seam assertions compare settled colours, not an in-flight arrival composite.
      guard rich.count == 3, rich.allSatisfy(fullyArrived) else {
        try await Task.sleep(for: .milliseconds(10))
        continue
      }
      let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: bitmap)
      let request = VNRecognizeTextRequest()
      request.recognitionLevel = .accurate
      try VNImageRequestHandler(cgImage: #require(bitmap.cgImage)).perform([request])
      choice = request.results?.first {
        $0.topCandidates(1).first?.string.contains("First caller fetches") == true
      }?.boundingBox
      if choice != nil { captured = bitmap; break }
      try await Task.sleep(for: .milliseconds(50))
    }
    let bitmap = try #require(captured)
    let box = try #require(choice)
    let y = Int((1 - box.midY) * Double(bitmap.pixelsHigh))
    let x = Int((width - 42) / width * Double(bitmap.pixelsWide))
    let canvas = try #require(bitmap.colorAt(x: 0, y: y)?.usingColorSpace(.deviceRGB))
    let surface = try #require(bitmap.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB))
    let scale = Double(bitmap.pixelsWide) / width
    let glyphVisible = (42..<59).contains { pointX in
      ((y - Int(7 * scale))...(y + Int(7 * scale))).contains { pixelY in
        guard let pixel = bitmap.colorAt(x: Int(Double(pointX) * scale), y: pixelY)?
          .usingColorSpace(.deviceRGB) else { return false }
        return abs(pixel.redComponent - surface.redComponent) > 0.2
      }
    }
    #expect(glyphVisible, "The row surface must not paint over its native radio glyph")
    let fragment = try #require(bitmap.colorAt(x: Int((width - 50) * scale), y: y)?
      .usingColorSpace(.deviceRGB))
    #expect(abs(fragment.redComponent - surface.redComponent) <= 1.0 / 255,
            "The option fragment and native row must have the same surface at their seam")
    let delta = abs(surface.redComponent - canvas.redComponent)
    #expect(delta > 0.025 && delta < 0.15,
            "The selected row's quiet fill must extend to the trailing gutter; delta \(delta)")
    #expect(abs(surface.redComponent - surface.blueComponent) < 0.02,
            "Selection is neutral, not system accent")

  }
}
