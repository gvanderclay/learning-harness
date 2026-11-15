import AppKit
import Testing
import WebKit

@testable import Questions
@testable import WebKitTestSupport

@Suite(.serialized)
@MainActor
struct QuestionChoiceAlignmentTests {
  @Test(.timeLimit(.minutes(2)), arguments: [480.0, 980.0],
        [NSAppearance.Name.aqua, .darkAqua])
  func glyphsFollowTheFirstLine(width: Double, appearance: NSAppearance.Name) async throws {
    for multi in [false, true] {
      for ask in [false, true] {
        let options = [
          CardOption(value: "a", markdown: "Only one caller fetches",
                     description: "Later callers wait for that same result."),
          CardOption(value: "b", markdown: String(
            repeating: "Every concurrent request waits for the first fetch to finish. ", count: 4
          ),
          description: nil),
          CardOption(value: "c", markdown: "No caller waits", description: nil),
        ]
        let content: CardContent = ask
          ? .ask(
            text: "Which requests share a fetch?",
            details: nil,
            options: options,
            multiSelect: multi
          )
          : .probe(
            text: "Which requests share a fetch?",
            details: nil,
            options: options,
            multiSelect: multi
          )
        let card = QuestionCard(id: CardID("alignment"), content: content, restored: nil)
        let fixture = ChoiceTestHost(card, width: width, appearance: appearance)
        defer { fixture.close() }
        try await fixture.load()
        let web = try #require(fixture.web)
        let origin = CGPoint.zero // DOM and snapshot both use the choices viewport's coordinates.
        let rows = try #require(try await fixture.run("""
        return [...document.querySelectorAll('.open-choice')].map(row => {
          const input = row.querySelector('input');
          const body = row.querySelector('.option-content');
          const first = body.querySelector('p, input') ?? body;
          const glyph = input.getBoundingClientRect();
          const label = first.getBoundingClientRect();
          const editor = first.matches('input');
          return {id: input.id, x: glyph.x, y: glyph.y, width: glyph.width, height: glyph.height,
                  firstLine: label.y + (editor ? label.height / 2 : parseFloat(getComputedStyle(first).lineHeight) / 2)};
        });
        """) as? [[String: Any]])
        #expect(rows.count == 4, "known choices and unknown/Other all keep a real input")
        let name = "\(Int(width))-\(appearance == .aqua ? "light" : "dark")-\(multi ? "checkbox" : "radio")\(ask ? "-other" : "")"
        let bitmap = try await fixture.snapshotChoices()
        let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
          .appendingPathComponent("../../../../.scratch/tmp/html-choices").standardizedFileURL
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try #require(bitmap.representation(using: .png, properties: [:]))
          .write(to: directory.appendingPathComponent("\(name)-web.png"))
        // Keep the mixed native/WebKit view only as visual evidence, never as pixel truth.
        let composite = try #require(fixture.host
          .bitmapImageRepForCachingDisplay(in: fixture.host.bounds))
        fixture.host.cacheDisplay(in: fixture.host.bounds, to: composite)
        try #require(composite.representation(using: .png, properties: [:]))
          .write(to: directory.appendingPathComponent("\(name).png"))
        var firstBox: CGRect?
        var firstGlyph: CGRect?
        for row in rows {
          let x = try #require(row["x"] as? Double)
          let y = try #require(row["y"] as? Double)
          let width = try #require(row["width"] as? Double)
          let height = try #require(row["height"] as? Double)
          let expected = origin.y + (try #require(row["firstLine"] as? Double))
          let box = CGRect(x: origin.x + x, y: origin.y + y, width: width, height: height)
          let glyph = try glyphBounds(in: bitmap, box: box, size: web.bounds.size)
          if row["id"] as? String == "choice-0" { firstBox = box; firstGlyph = glyph }
          #expect(abs(glyph.midY - expected) <= 1,
                  "\(name) \(row["id"] ?? "") glyph \(glyph), first-line centre \(expected)")
          #expect(abs(box.midY - expected) <= 0.5, "The real input box follows the first line")
        }
        card.toggle("a")
        try await fixture.wait("selected input paint") {
          try await fixture
            .run("return document.querySelector('#choice-0').checked;") as? Bool == true
        }
        let after = try await fixture.snapshotChoices()
        try #require(after.representation(using: .png, properties: [:]))
          .write(to: directory.appendingPathComponent("\(name)-selected-web.png"))
        let selectedComposite = try #require(fixture.host
          .bitmapImageRepForCachingDisplay(in: fixture.host.bounds))
        fixture.host.cacheDisplay(in: fixture.host.bounds, to: selectedComposite)
        try #require(selectedComposite.representation(using: .png, properties: [:]))
          .write(to: directory.appendingPathComponent("\(name)-selected.png"))
        let selectedGlyph = try glyphBounds(
          in: after,
          box: #require(firstBox),
          size: web.bounds.size
        )
        let unselectedGlyph = try #require(firstGlyph)
        #expect(abs(selectedGlyph.width - unselectedGlyph.width) <= 1,
                "Checked inputs retain their visible outer ring/box, not just a dot/tick")
        #expect(abs(selectedGlyph.height - unselectedGlyph.height) <= 1)
        #expect(abs(selectedGlyph.midY - unselectedGlyph.midY) <= 1)
        // :focus-visible is intentionally inactive in this never-key host; active-window
        // keyboard focus remains an explicit owner/live check, not a manufactured capture.
      }
    }
  }

  /// Measure actual browser glyph ink inside the real input, excluding row border/fill.
  /// The same 3% contrast cutoff used by TextInkBounds catches pale unselected glyphs.
  private func glyphBounds(in bitmap: NSBitmapImageRep, box: CGRect,
                           size: CGSize) throws -> CGRect {
    let scale = CGFloat(bitmap.pixelsWide) / size.width
    let background = try #require(bitmap.colorAt(x: Int((box.maxX + 3) * scale),
                                                 y: Int(box.midY * scale))?
        .usingColorSpace(.deviceRGB))
    var points: [CGPoint] = []
    for y in Int(box.minY * scale)..<Int(box.maxY * scale) {
      for x in Int(box.minX * scale)..<Int(box.maxX * scale) {
        let pixel = try #require(bitmap.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB))
        if abs(pixel.redComponent - background.redComponent) > 0.03 {
          points.append(CGPoint(x: CGFloat(x) / scale, y: CGFloat(y) / scale))
        }
      }
    }
    let minY = try #require(points.map(\.y).min(), "The real input glyph must be visible")
    let maxY = try #require(points.map(\.y).max())
    let minX = try #require(points.map(\.x).min())
    let maxX = try #require(points.map(\.x).max())
    return CGRect(x: minX, y: minY, width: maxX - minX + 1 / scale,
                  height: maxY - minY + 1 / scale)
  }
}
