import AppKit
import Connection
import Foundation
import Testing
import WebKit

@testable import Session
@testable import WebKitTestSupport

// Extend the serialized hidden-window suite: the production SessionView, renderer, native
// layout and composer, never a parallel presentation fixture.
extension OffscreenReadingTests {
  /// A course lesson hands over its material, so a tool read in one carries the quiet line
  /// "Outside this lesson's material" (ticket 06). Captures are disposable evidence of the
  /// reading column at the 1036 pt default width and the 480 pt content minimum, in both
  /// appearances; the native chrome around it is checked in the running app.
  @Test(.timeLimit(.minutes(1)), arguments: [1036.0, 480.0], [false, true])
  func outsideReadingLineInACourseLesson(width: CGFloat, dark: Bool) async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    fixture.window.setContentSize(NSSize(width: width, height: 800))
    fixture.host.frame.size = NSSize(width: width, height: 800)
    fixture.host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await fixture.open(history: [
      .sourceRead(id: "read", source: .init(
        tool: .read, target: "~/notes/tides.md",
        text: "# Tides\n\nThe Moon's gravity raises two tidal bulges."
      )),
      .text(id: "reply", author: .tutor, text: "The notes agree with the lesson.",
            failed: false),
    ], lesson: SessionLesson(
      course: CourseID("tides-5f3a9c21"), lesson: "c1-l1", number: "1.1",
      title: "The Moon and the ocean", goal: "Explain how the Moon raises two tidal bulges."
    ))
    try await fixture.wait("The saved read must mount") {
      !fixture.descendants(of: WKWebView.self).isEmpty
    }
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    let deadline = ContinuousClock.now + .seconds(8)
    var text = ""
    while !text.contains("Outside this lesson's material") {
      fixture.host.layoutSubtreeIfNeeded()
      text = try await web.boundedEvaluateJavaScript("document.body.innerText") as? String ?? ""
      guard ContinuousClock.now < deadline else {
        Issue.record("The outside-reading line never rendered: \(text)")
        return
      }
      try await Task.sleep(for: .milliseconds(10))
    }
    #expect(text.contains("Looked through your files · 1 step"))
    #expect(fixture.model.courseLesson?.lesson == "c1-l1")
    let png = try #require(try await paintedPNG(web))
    let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../.scratch/tmp/ui-validation", isDirectory: true)
      .standardizedFileURL
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try png.write(to: directory.appendingPathComponent(
      "outside-reading-\(Int(width))-\(dark ? "dark" : "light").png"
    ))
  }

  /// A hidden web view can answer a snapshot before its first paint, which is an image with no
  /// bitmap; the capture waits for pixels rather than recording an empty one.
  private func paintedPNG(_ web: WKWebView) async throws -> Data? {
    let deadline = ContinuousClock.now + .seconds(8)
    while ContinuousClock.now < deadline {
      let image = try await waitForWebKit("Course lesson reading snapshot") { wait in
        web.takeSnapshot(with: nil) { image, error in
          MainActor.assumeIsolated {
            wait.settle(error.map { .failure($0) } ?? .success(WebKitValue(value: image)))
          }
        }
      } as? NSImage
      if let data = image?.tiffRepresentation,
         let png = NSBitmapImageRep(data: data)?.representation(using: .png, properties: [:]) {
        return png
      }
      try await Task.sleep(for: .milliseconds(50))
    }
    return nil
  }
}
