import AppKit
import CoreText
import Testing

@testable import Questions

@MainActor
struct NewYorkWeightTests {
  private static let sample =
    "Shared requests avoid duplicate fetches. Hamburgefontsiv 0123456789"

  @Test(.timeLimit(.minutes(1)), arguments: [NSAppearance.Name.aqua, .darkAqua])
  func serifMediumMatchesTheNativeNewYorkFace(appearance: NSAppearance.Name) async throws {
    let page = OffscreenWebPage(width: 980)
    page.view.appearance = NSAppearance(named: appearance)
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      window.renderConversation([{id: 'weights', expanded: true, blocks: [
        {kind: 'markdown', text: '> [!IMPORTANT]\n> ' + sample},
        {kind: 'review', text: 'Check', children: [{kind: 'markdown', text: sample}]},
        {kind: 'markdown', face: 'answer', text: '> [!IMPORTANT]\n> ' + sample},
        {kind: 'response', children: [{kind: 'option', children: [
          {kind: 'markdown', text: '> [!IMPORTANT]\n> ' + sample}
        ]}]}
      ]}], 'weights', 1);
      const nodes = [document.querySelector('.lesson-callout p'),
                     document.querySelector('.lesson-review > .lesson-markdown p')];
      const width = node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect().width;
      };
      // Force layout before waiting: only requested fonts are covered by fonts.ready.
      nodes.forEach(width);
      await document.fonts.ready;
      const sans = ['.callout-label', '.answer-text .lesson-callout p',
                    '.option-content .lesson-callout p'].map(selector => {
        const style = getComputedStyle(document.querySelector(selector));
        return [style.fontFamily, style.fontWeight];
      });
      return nodes.map(node => {
        const style = getComputedStyle(node);
        const actual = width(node);
        const controls = [400, 500, 600].map(weight => {
          const clone = node.cloneNode(true);
          clone.style.fontWeight = weight;
          node.after(clone);
          const measured = width(clone);
          clone.remove();
          return measured;
        });
        return {size: parseFloat(style.fontSize), weight: style.fontWeight,
                family: style.fontFamily, actual, controls, sans};
      });
      """#, arguments: ["sample": Self.sample]
    )
    let rows = try #require(result as? [[String: Any]])
    try #require(rows.count == 2)
    for row in rows {
      let size = try #require(row["size"] as? Double)
      #expect([16.0, 18.0].contains(size))
      #expect(row["weight"] as? String == "496")
      #expect((row["family"] as? String)?.hasPrefix("ui-serif") == true)
      #expect(row["sans"] as? [[String]] == Array(
        repeating: ["system-ui, sans-serif", "500"],
        count: 3
      ))
      let actual = try #require(row["actual"] as? Double)
      let controls = try #require(row["controls"] as? [Double])
      try #require(controls.count == 3)
      let nativeFonts = try [NSFont.Weight.regular, .medium, .semibold].map { weight in
        let descriptor = try #require(
          NSFont.systemFont(ofSize: size, weight: weight).fontDescriptor.withDesign(.serif)
        )
        let font = try #require(NSFont(descriptor: descriptor, size: size))
        return font
      }
      #expect(nativeFonts.map(\.fontName) == [
        ".NewYork-Regular", ".NewYork-Medium", ".NewYork-Semibold",
      ])
      let native = nativeFonts.map {
        (Self.sample as NSString).size(withAttributes: [.font: $0]).width
      }
      // Named New York Medium/Semibold are wght 496/568, not CSS 500/600.
      for (font, weight) in zip(nativeFonts.suffix(2), [496, 568]) {
        let variation = try #require(CTFontCopyVariation(font) as? [NSNumber: NSNumber])
        #expect(variation[NSNumber(value: 0x7767_6874)]?.intValue == weight)
      }
      print(
        "New York \(appearance.rawValue) \(size) px: actual \(actual), web controls \(controls), native \(native)"
      )
      #expect(abs(actual - native[1]) < 0.01, "\(row); native regular/medium/semibold: \(native)")
      #expect(abs(controls[0] - native[0]) < 0.01)
      // Identify the uncorrected CSS values as variable-axis instances, not
      // synthesized Regular or rounded-up Semibold. This also checks optical size.
      for (index, weight) in [(1, 500), (2, 600)] {
        let descriptor = CTFontDescriptorCreateWithAttributes([
          kCTFontVariationAttribute: [NSNumber(value: 0x7767_6874): weight],
        ] as CFDictionary)
        let font = CTFontCreateCopyWithAttributes(nativeFonts[0], size, nil, descriptor)
        let width = (Self.sample as NSString).size(withAttributes: [.font: font]).width
        #expect(abs(controls[index] - width) < 0.01)
      }
      #expect(controls[1] - controls[0] > 5)
      #expect(controls[2] - controls[1] > 5)
    }
  }
}
