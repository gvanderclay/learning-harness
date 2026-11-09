import AppKit
import WebKit

/// The sheet keeps WebKit wheel delivery; pinch uses the same bounded diagram zoom.
final class DiagramFocusWebView: WKWebView {
  override func magnify(with event: NSEvent) {
    zoom(by: max(0.01, 1 + event.magnification), at: event.locationInWindow)
  }

  private func zoom(by factor: Double, at windowPoint: NSPoint) {
    let point = convert(windowPoint, from: nil)
    let y = isFlipped ? point.y : bounds.height - point.y
    callAsyncJavaScript(
      "window.diagramFocus?.zoom(factor, x, y)",
      arguments: ["factor": factor, "x": point.x, "y": y], in: nil, in: .page,
      completionHandler: { _ in }
    )
  }
}
