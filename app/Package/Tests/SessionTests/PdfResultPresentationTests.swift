import AppKit
import Connection
import Foundation
import Testing
import WebKit

@testable import Session
@testable import WebKitTestSupport

// Extend the serialized hidden-window suite: use its production SessionView, snapshot feed,
// renderer, disclosure bridge and native layout rather than a parallel presentation fixture.
extension OffscreenReadingTests {
  @Test(.timeLimit(.minutes(1)), arguments: PdfPresentationSample.matrix,
        [NSScroller.Style.overlay, .legacy])
  func savedPdfResultPresentation(sample: PdfPresentationSample,
                                  scrollerStyle: NSScroller.Style) async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    fixture.window.setContentSize(NSSize(width: sample.width, height: 800))
    fixture.host.frame.size = NSSize(width: sample.width, height: 800)
    fixture.host.appearance = NSAppearance(named: sample.dark ? .darkAqua : .aqua)
    try await fixture.open(history: [
      .sourceRead(id: "pdf-result", source: .init(
        tool: .pdf, target: PdfPresentationSample.path, text: sample.delivery))
    ])
    try await fixture.wait("Saved PDF reader must exist") {
      !fixture.descendants(of: WKWebView.self).isEmpty
    }
    try await fixture.setScrollerStyle(scrollerStyle)
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    try await waitForPdfDOM(web, fixture: fixture, predicate:
      "document.querySelector('.process-row') && document.querySelector('details')")
    let collapsed = try #require(try await web.boundedJavaScript("""
    const details = document.querySelector('details');
    const output = document.querySelector('pre.lesson-output');
    return {
      label: details.querySelector('summary').getAttribute('aria-label'),
      help: details.querySelector('summary').title,
      rowText: details.querySelector('.process-label').textContent,
      // WebKit retains a child rect inside closed details. Visibility and the enclosing
      // summary-only height establish that the delivery is neither painted nor laid out
      // into the reading column; a zero child-rect count would assert the wrong behavior.
      closed: !details.open && !output.checkVisibility() &&
        Math.abs(details.getBoundingClientRect().height -
          details.querySelector('summary').getBoundingClientRect().height) < 1,
      control: details.querySelector('summary').getAttribute('aria-label')
    };
    """) as? [String: Any])
    #expect(collapsed["label"] as? String == PdfPresentationSample.label)
    #expect(collapsed["control"] as? String == PdfPresentationSample.label)
    #expect(collapsed["help"] as? String == PdfPresentationSample.label)
    if sample.width == 480 {
      let rowText = try #require(collapsed["rowText"] as? String)
      #expect(rowText.contains("…"), "narrow PDF target truncates in the middle")
      #expect(rowText.hasPrefix("PDF reader"))
      #expect(rowText.hasSuffix("validation"))
      #expect(rowText.count < PdfPresentationSample.label.count)
    }
    #expect(collapsed["closed"] as? Bool == true, "\(collapsed)")
    try await savePdfRender(web, sample: sample, scrollerStyle: scrollerStyle, state: "-collapsed")
    #expect(fixture.model.expandedDisclosures.isEmpty)

    _ = try await web.boundedEvaluateJavaScript("document.querySelector('summary').click(); null;")
    try await fixture.wait("PDF disclosure press must reach session-local state") {
      fixture.model.expandedDisclosures.contains("pdf-result")
    }
    // Opening details schedules its overflow check. Wait for the real Show all state rather
    // than assuming that all saved delivery text fits under the existing 16rem output cap.
    try await waitForPdfDOM(web, fixture: fixture, predicate: """
    (() => {
      const output = document.querySelector('pre.lesson-output');
      const toggle = document.querySelector('.output-toggle');
      return document.querySelector('details')?.open &&
        document.querySelector('summary').getAttribute('aria-expanded') === 'true' &&
        output.clientHeight > 0 &&
        (output.scrollHeight <= output.clientHeight + 1 || !toggle.hidden);
    })()
    """)
    let wasCapped = try await web.boundedEvaluateJavaScript("""
    (() => {
      const toggle = document.querySelector('.output-toggle');
      const capped = !toggle.hidden;
      if (capped) toggle.click();
      window.webkit.messageHandlers.conversationHeight.postMessage(window.measureConversation());
      return capped;
    })()
    """) as? Bool ?? false
    if sample.kind != .failure { #expect(wasCapped, "success/warning exercise Show all") }
    try await waitForPdfDOM(web, fixture: fixture, predicate: """
    (() => {
      const output = document.querySelector('pre.lesson-output');
      return output.clientHeight >= output.scrollHeight - 1;
    })()
    """)
    let metrics = try #require(try await web.boundedJavaScript(Self.pdfPresentationMetrics,
                                                               arguments: [
                                                                 "expected": sample.delivery,
                                                                 "path": PdfPresentationSample.path,
                                                                 "token": PdfPresentationSample
                                                                   .longToken
                                                               ]) as? [String: Any])
    for flag in ["verbatim", "plain", "fits", "allLinesVisible", "pathWrapped", "longLineWrapped"] {
      #expect(metrics[flag] as? Bool == true, "\(flag): \(sample), \(metrics)")
    }
    #expect(metrics["dark"] as? Bool == sample.dark)
    #expect((metrics["labelContrast"] as? Double ?? 0) >= 4.5)
    #expect((metrics["outputContrast"] as? Double ?? 0) >= 4.5)
    #expect((metrics["controlContrast"] as? Double ?? 0) >= 4.5)
    #expect((metrics["toggleContrast"] as? Double ?? 0) >= 4.5)
    // Both 28pt gutters remain inside the native viewport. At a 480pt window the page is
    // 424pt for overlay, or 407pt when the legacy scroller occupies its native 17pt gutter.
    // Use the SDK's metrics, not a literal scroller width or the measured web/clip width.
    let native = try #require(fixture.descendants(of: NSScrollView.self).first)
    #expect(native.scrollerStyle == scrollerStyle)
    let expectedWidth = try #require(fixture.expectedReadingWidth(scrollerStyle: scrollerStyle))
    #expect(abs(web.frame.width - expectedWidth) < 1)
    #expect(abs(fixture.host.frame.width - Double(sample.width)) < 1)
    if sample.width == 480 {
      #expect((metrics["labelLines"] as? Int ?? 0) > 1)
    }
    if sample.kind == .failure {
      #expect(sample.delivery.hasPrefix("PDF failed:"))
      #expect(!sample.delivery.contains("PDF reading complete"))
      #expect(!(collapsed["label"] as? String ?? "").contains("The tutor read"))
    }
    // Hidden pages can throttle animation-frame measurements. As in the scroll tests,
    // submit the real DOM measurement through the production bridge before checking native
    // geometry. This is not replacement content or a second layout implementation.
    _ = try await web.boundedEvaluateJavaScript("""
    window.webkit.messageHandlers.conversationHeight.postMessage(window.measureConversation());
    null;
    """)
    let height = try #require(metrics["height"] as? Double)
    try await fixture.wait("Native web frame must contain the entire expanded PDF delivery") {
      web.frame.height >= height - 1
        && fixture.geometries.last.map {
          $0.contentSize.width <= $0.containerSize.width + 1
        } == true
    }
    try await savePdfRender(web, sample: sample, scrollerStyle: scrollerStyle)

    // Show less and the outer disclosure are distinct controls; both must still work
    // after fully revealing a delivery, and neither may discard any saved bytes.
    if wasCapped {
      _ = try await web.boundedEvaluateJavaScript(
        "document.querySelector('.output-toggle').click(); null;")
      try await waitForPdfDOM(web, fixture: fixture, predicate: """
      document.querySelector('.output-toggle').textContent === 'Show all' &&
        document.querySelector('pre.lesson-output').scrollHeight >
          document.querySelector('pre.lesson-output').clientHeight + 1
      """)
    }
    _ = try await web.boundedEvaluateJavaScript("document.querySelector('summary').click(); null;")
    try await fixture.wait("Closing the PDF disclosure must reach session-local state") {
      fixture.model.expandedDisclosures.isEmpty
    }
    try await waitForPdfDOM(web, fixture: fixture, predicate:
      "!document.querySelector('details').open && document.querySelector('summary').getAttribute('aria-expanded') === 'false'")
    let retained = try await web.boundedEvaluateJavaScript(
      "document.querySelector('pre.lesson-output').textContent") as? String
    #expect(retained == sample.delivery)
    #expect(fixture.window.isVisible == false)
    #expect(fixture.window.isKeyWindow == false)
  }

  private func waitForPdfDOM(
    _ web: WKWebView, fixture: OffscreenReadingHost, predicate: String
  ) async throws {
    let deadline = ContinuousClock.now + .seconds(8)
    while ContinuousClock.now < deadline {
      fixture.host.layoutSubtreeIfNeeded()
      if try await web.boundedEvaluateJavaScript("Boolean(\(predicate))") as? Bool == true {
        return
      }
      try await Task.sleep(for: .milliseconds(10))
    }
    throw WebKitWaitFailed(description: "Saved PDF presentation not ready: \(predicate)")
  }

  private func savePdfRender(
    _ web: WKWebView, sample: PdfPresentationSample, scrollerStyle: NSScroller.Style,
    state: String = ""
  ) async throws {
    // Same WebKit snapshot/PNG path as LessonContentTests; capture the full production
    // document, not just the native viewport. These are disposable evidence, not goldens.
    let snapshot = try #require(try await waitForWebKit("PDF result snapshot") { wait in
      web.takeSnapshot(with: nil) { image, error in
        MainActor.assumeIsolated {
          wait.settle(error.map { .failure($0) } ?? .success(WebKitValue(value: image)))
        }
      }
    } as? NSImage)
    let tiff = try #require(snapshot.tiffRepresentation)
    let bitmap = try #require(NSBitmapImageRep(data: tiff))
    let png = try #require(bitmap.representation(using: .png, properties: [:]))
    let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../.scratch/tmp/ui-validation", isDirectory: true)
      .standardizedFileURL
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try png.write(to: directory.appendingPathComponent(
      "pdf-result-\(sample.kind.rawValue)-\(sample.dark ? "darkAqua" : "aqua")-\(sample.width)-\(scrollerStyle == .legacy ? "legacy" : "overlay")\(state).png"))
  }

  private static let pdfPresentationMetrics = """
  const output = document.querySelector('pre.lesson-output');
  const label = document.querySelector('.lesson-output-head .lesson-label');
  const summary = document.querySelector('summary');
  const toggle = document.querySelector('.output-toggle');
  // Force layout before waiting for the fonts it requested (decisions §16).
  output.getBoundingClientRect();
  await document.fonts.ready;
  const rects = (node, start = 0, end = node.textContent.length) => {
    const range = document.createRange();
    range.setStart(node.firstChild, start);
    range.setEnd(node.firstChild, end);
    return [...range.getClientRects()];
  };
  const pageWidth = document.documentElement.clientWidth;
  const fits = node => {
    const r = node.getBoundingClientRect();
    return r.left >= -1 && r.right <= pageWidth + 1 &&
      node.scrollWidth <= node.clientWidth + 1;
  };
  const box = output.getBoundingClientRect();
  const allLinesVisible = rects(output).every(r =>
    r.left >= box.left && r.right <= box.right + 1 &&
    r.top >= box.top && r.bottom <= box.bottom + 1);
  const pathStart = output.textContent.indexOf(path);
  const tokenStart = output.textContent.indexOf(token);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d');
  const rgb = color => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const luminance = color => rgb(color).map(c => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = node => {
    let background = node;
    while (background.parentElement &&
      getComputedStyle(background).backgroundColor === 'rgba(0, 0, 0, 0)') {
      background = background.parentElement;
    }
    const a = luminance(getComputedStyle(node).color);
    const b = luminance(getComputedStyle(background).backgroundColor);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };
  return {
    verbatim: output.textContent === expected,
    plain: output.children.length === 0 && !output.querySelector('h2, ul, a'),
    fits: [label, summary, output, output.parentElement].every(fits) &&
      document.documentElement.scrollWidth <= pageWidth + 1,
    allLinesVisible,
    pathWrapped: pathStart >= 0 && rects(output, pathStart, pathStart + path.length).length > 1,
    longLineWrapped: tokenStart >= 0 && rects(output, tokenStart, tokenStart + token.length).length > 1,
    labelLines: rects(label).length,
    dark: matchMedia('(prefers-color-scheme: dark)').matches,
    labelContrast: contrast(label), outputContrast: contrast(output),
    controlContrast: contrast(summary), toggleContrast: contrast(toggle),
    height: document.querySelector('#content').getBoundingClientRect().height
  };
  """
}

/// Synthetic saved delivery bytes, shaped by pdfDeliveryText (pdf-reader/src/index.ts)
/// and checkPdfQuotes (pdf-reader/src/quotes.ts). No book content or reader execution.
struct PdfPresentationSample: Sendable {
  enum Kind: String, CaseIterable, Sendable { case success, warning, failure }
  let kind: Kind
  let dark: Bool
  let width: Int
  static let matrix = Kind.allCases.flatMap { kind in
    [false, true].flatMap { dark in
      [480, 1036].map { PdfPresentationSample(kind: kind, dark: dark, width: $0) }
    }
  }
  static let filename = "synthetic-reference-with-a-long-name-for-narrow-reader-layout-validation.pdf"
  static let folder = "synthetic-reference-folder-with-a-long-name-for-layout-validation"
  static let path = "/allowed/" + String(
    repeating: "synthetic-nested-reference-directory/",
    count: 8)
    + folder + "/" + filename
  static let label = "PDF reader result for \(filename) in \(folder)"
  static let longToken = String(repeating: "syntheticUnbrokenReference", count: 10)

  var delivery: String {
    if kind == .failure {
      return "PDF failed: synthetic source is no longer allowed: \(Self.path); "
        + "diagnostic reference: \(Self.longToken)\n\n"
        + "Continue with what you can establish from the session and flag the gap to the learner."
    }
    let checked = "Checked text quotes (substring only; not answer correctness or inference):"
    let quoteSection = kind == .warning
      ? """
      \(checked)
      WARNING: Missing, malformed, duplicate or oversized pdf-quotes appendix; no text quotes verified.
      No verified text quotes. This does not verify the answer.
      """
      : """
      \(checked)
      VERIFIED — PDF page 23 (printed label "1"): "A synthetic shared result." — Whitespace-normalized substring found on the consulted page.
      UNVERIFIED — PDF page 24 (printed label "2"): "An invented absent sentence." — Quote not found on this page with whitespace normalization only.
      """
    return """
    PDF reading complete — the reader's brief on "\(Self.path)" follows, with page citations. Weave it into the lesson and cite pages when you use it:

    ## Synthetic reader brief

    A synthetic explanation of a shared result (PDF page 23, printed page 1).

    ### Observations
    - A synthetic leader produces one result (PDF page 23, printed page 1).
    - Synthetic followers reuse it (PDF page 24, printed page 2).
    - Diagnostic reference: \(Self.longToken)

    \(quoteSection)

    Pages consulted: 23, 24
    """
  }
}
