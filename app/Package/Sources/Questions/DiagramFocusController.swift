import AppKit
import ShortcutKit
import WebKit

/// A transient native sheet, leaving the single persistent conversation page intact.
@MainActor
final class DiagramFocusController: NSObject, WKNavigationDelegate {
  static let document = LessonCoordinator.directory.appendingPathComponent("diagram-focus.html")
  let panel: DiagramFocusPanel
  let webView: DiagramFocusWebView
  var onClose: (() -> Void)?
  private let svg: String
  private(set) var ready = false
  private let status = NSTextField(labelWithString: "Drag to pan · scroll to zoom")

  init(svg: String, size: NSSize, shortcuts: ShortcutStore = .shared) {
    self.svg = svg
    panel = DiagramFocusPanel(
      contentRect: NSRect(origin: .zero, size: size),
      styleMask: [.titled, .resizable], backing: .buffered, defer: false
    )
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    webView = DiagramFocusWebView(frame: .zero, configuration: configuration)
    super.init()
    panel.title = "Diagram"
    panel.isReleasedWhenClosed = false
    panel.contentMinSize = NSSize(width: 360, height: 240)
    panel.dismiss = { [weak self] in self?.close() }
    webView.navigationDelegate = self
    webView.underPageBackgroundColor = .textBackgroundColor
    configureContent(shortcuts: shortcuts)
    webView.loadFileURL(Self.document, allowingReadAccessTo: LessonCoordinator.directory)
  }

  @discardableResult
  func present(on parent: NSWindow) -> Bool {
    guard parent.isVisible, parent.attachedSheet == nil else { return false }
    parent.beginSheet(panel)
    return true
  }

  func close() {
    if let parent = panel.sheetParent { parent.endSheet(panel) }
    panel.orderOut(nil)
    webView.stopLoading()
    onClose?()
  }

  private func button(_ label: String, symbol: String, action: Selector) -> NSButton {
    let button = NSButton(
      image: NSImage(systemSymbolName: symbol, accessibilityDescription: label)!,
      target: self, action: action
    )
    button.bezelStyle = .rounded
    button.setAccessibilityLabel(label)
    button.toolTip = label
    if label == "Close" {
      button.keyEquivalent = "\u{1b}"
      button.keyEquivalentModifierMask = []
    }
    return button
  }

  private func configureContent(shortcuts: ShortcutStore) {
    let content = DiagramFocusContent(
      shortcuts: shortcuts,
      isActiveSheet: { [weak panel] in
        guard let panel else { return false }
        return panel.isKeyWindow && panel.sheetParent?.attachedSheet === panel
      },
      close: { [weak self] in self?.close() }
    )
    panel.contentView = content
    let controls = NSStackView(views: [
      button("Zoom out", symbol: "minus", action: #selector(zoomOut)),
      button(
        "Fit diagram to view",
        symbol: "arrow.up.left.and.arrow.down.right",
        action: #selector(fit)
      ),
      button("Zoom in", symbol: "plus", action: #selector(zoomIn)),
      button("Close", symbol: "xmark", action: #selector(dismiss)),
    ])
    controls.orientation = .horizontal
    controls.spacing = 8
    status.font = .systemFont(ofSize: 14)
    status.textColor = .secondaryLabelColor
    status.lineBreakMode = .byTruncatingTail
    for view in [webView, status, controls] {
      view.translatesAutoresizingMaskIntoConstraints = false
      content.addSubview(view)
    }
    NSLayoutConstraint.activate([
      webView.topAnchor.constraint(equalTo: content.topAnchor),
      webView.leadingAnchor.constraint(equalTo: content.leadingAnchor),
      webView.trailingAnchor.constraint(equalTo: content.trailingAnchor),
      webView.bottomAnchor.constraint(equalTo: controls.topAnchor, constant: -12),
      controls.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -16),
      controls.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -12),
      status.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 16),
      status.trailingAnchor.constraint(lessThanOrEqualTo: controls.leadingAnchor, constant: -12),
      status.centerYAnchor.constraint(equalTo: controls.centerYAnchor),
    ])
  }

  @objc private func zoomIn() { webView.evaluateJavaScript("window.diagramFocus?.zoom(1.25)") }
  @objc private func zoomOut() { webView.evaluateJavaScript("window.diagramFocus?.zoom(1 / 1.25)") }
  @objc private func fit() { webView.evaluateJavaScript("window.diagramFocus?.fit()") }
  @objc private func dismiss() { close() }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    webView.callAsyncJavaScript(
      "window.diagramFocus = window.createDiagramFocus(document.getElementById('diagram-focus'), svg); return true",
      arguments: ["svg": svg], in: nil, in: .page,
      completionHandler: { [weak self] result in
        switch result {
        case .success: self?.ready = true
        case .failure: self?.status.stringValue = "Diagram could not be displayed. Close and expand it again."
        }
      }
    )
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    displayFailed()
  }

  func webView(
    _ webView: WKWebView,
    didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    displayFailed()
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { displayFailed() }

  private func displayFailed() {
    ready = false
    status.stringValue = "Diagram could not be displayed. Close and expand it again."
  }

  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async
    -> WKNavigationActionPolicy
  {
    navigationAction.navigationType == .other
      && navigationAction.request.url?.absoluteString == Self.document
      .absoluteString ? .allow : .cancel
  }
}
