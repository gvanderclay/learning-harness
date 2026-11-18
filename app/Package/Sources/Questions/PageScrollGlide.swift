import AppKit
import SwiftUI

extension NSScrollView {
  /// Explicit keyboard navigation only. Streaming updates keep their existing scroll policy.
  func scrollPage(to edge: VerticalEdge,
                  reduceMotion: Bool = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion) {
    PageScrollGlide.move(self, to: edge, reduceMotion: reduceMotion)
  }

  fileprivate func pageOrigin(at edge: VerticalEdge) -> NSPoint? {
    guard let documentView else { return nil }
    let clip = contentView
    let inset = edge == .top ? clip.contentInsets.top : clip.contentInsets.bottom
    var bounds = clip.bounds
    bounds.origin.y = (edge == .top) == documentView.isFlipped
      ? documentView.frame.minY - inset : documentView.frame.maxY + inset - bounds.height
    return clip.constrainBoundsRect(bounds).origin
  }
}

@MainActor
private final class PageScrollGlide: NSObject {
  // The arrow can arrive through the page or a focused read-only WKWebView. Both own the
  // same clip view, but different windows must be independently interruptible.
  private static let active = NSMapTable<NSScrollView, PageScrollGlide>.weakToWeakObjects()
  private weak var scroll: NSScrollView?
  private weak var document: NSView?

  static func move(_ scroll: NSScrollView, to edge: VerticalEdge, reduceMotion: Bool) {
    active.object(forKey: scroll)?.cancel()
    guard let target = scroll.pageOrigin(at: edge) else { return }
    let clip = scroll.contentView
    guard target != clip.bounds.origin else { return }
    if reduceMotion {
      clip.scroll(to: target)
      scroll.reflectScrolledClipView(clip)
      return
    }

    let glide = PageScrollGlide()
    glide.scroll = scroll
    glide.document = scroll.documentView
    active.setObject(glide, forKey: scroll)
    for name in [
      NSScrollView.willStartLiveScrollNotification,
      NSScrollView.didLiveScrollNotification
    ] {
      NotificationCenter.default.addObserver(
        glide,
        selector: #selector(readerScrolled(_:)),
        name: name,
        object: scroll
      )
    }
    NSAnimationContext.runAnimationGroup { context in
      context.duration = 0.24
      context.timingFunction = CAMediaTimingFunction(name: .easeOut)
      clip.animator().setBoundsOrigin(target)
    } completionHandler: {
      Task { @MainActor in glide.finished(at: target, edge: edge) }
    }
  }

  @objc private func readerScrolled(_: Notification) { cancel() }

  private func cancel() {
    guard let scroll, Self.active.object(forKey: scroll) === self else { return }
    detach(from: scroll)
    let clip = scroll.contentView
    // The animator advances the real bounds. Stop at the live position, not at its target.
    NSAnimationContext.runAnimationGroup { context in
      context.duration = 0
      clip.animator().setBoundsOrigin(clip.bounds.origin)
    }
  }

  private func finished(at target: NSPoint, edge: VerticalEdge) {
    guard let scroll, Self.active.object(forKey: scroll) === self else { return }
    detach(from: scroll)
    // A reply can grow during the glide. Only a completed trip to the bottom should
    // pick up the new end; an interrupted trip must never pull the reader back.
    if edge == .bottom, scroll.documentView === document,
       abs(scroll.contentView.bounds.minY - target.y) < 1,
       let end = scroll.pageOrigin(at: .bottom), end != target {
      scroll.contentView.scroll(to: end)
      scroll.reflectScrolledClipView(scroll.contentView)
    }
  }

  private func detach(from scroll: NSScrollView) {
    Self.active.removeObject(forKey: scroll)
    NotificationCenter.default.removeObserver(self)
  }
}
