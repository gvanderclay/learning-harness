import AppKit
import SwiftUI
import Testing

@testable import Questions

@Suite(.serialized)
@MainActor
struct ReadyQuestionArrivalTests {
  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [false, true])
  func readinessOrTimeoutReleasesPaintWithoutChangingLayout(reduced: Bool,
                                                            timeout: Bool) async throws {
    let marker = NSView()
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 200, height: 200),
                          styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: AnyView(EmptyView()))
    host.frame.size = .init(width: 200, height: 200)
    window.contentView = host
    func content(ready: Bool) -> AnyView {
      AnyView(ArrivalMarker(view: marker)
        .frame(width: 80, height: 40)
        .modifier(ReadyQuestionArrival(ready: ready, reduceMotion: reduced))
        .frame(width: 200, height: 200, alignment: .topLeading))
    }
    host.rootView = content(ready: false)
    defer {
      host.rootView = AnyView(EmptyView())
      window.contentView = nil
      window.close()
    }
    let start = ContinuousClock.now
    // A bounded sample of the waiting state, not a delay that changes scroll geometry.
    try await Task.sleep(for: .milliseconds(100))
    host.layoutSubtreeIfNeeded()
    CATransaction.flush()
    #expect(opacity(of: marker) == 0)
    let waitingSize = host.fittingSize
    let waitingOrigin = marker.convert(NSPoint.zero, to: host)
    #expect(marker.frame.size == .init(width: 80, height: 40))
    if !timeout { host.rootView = content(ready: true) }

    var sawPartial = false
    // A liveness bound, not the product's timing: under the full parallel `just check` the main
    // actor stalls (a 10 ms sleep resumed after up to 1.5 s, .scratch/arrival-check-probe.log),
    // so a tight wall-clock ceiling measured the runner. The timing floor is asserted below; the
    // typical release (~0.1–0.4 s ready, ~1.0 s timeout) is in .scratch/reports/question-arrival.md.
    let deadline = start + ReadyQuestionArrival.timeout + .seconds(15)
    while opacity(of: marker) < 0.999 {
      try #require(ContinuousClock.now < deadline, "A failed fragment must never hide controls")
      host.layoutSubtreeIfNeeded()
      CATransaction.flush()
      let value = opacity(of: marker)
      sawPartial = sawPartial || value > 0.01 && value < 0.99
      if reduced { #expect(value < 0.01 || value > 0.99) }
      #expect(host.fittingSize == waitingSize)
      try await Task.sleep(for: .milliseconds(10))
    }
    let releasedOrigin = marker.convert(NSPoint.zero, to: host)
    #expect(abs(abs(waitingOrigin.y - releasedOrigin.y) - (reduced ? 0 : Motion.rise)) < 0.1)
    if !reduced { #expect(sawPartial) }
    if timeout {
      #expect(start.duration(to: .now) >= ReadyQuestionArrival.timeout)
    }
    #expect(!window.isVisible)
    #expect(!window.isKeyWindow)
  }

  private func opacity(of view: NSView) -> Float {
    guard !view.isHiddenOrHasHiddenAncestor, let first = view.layer else { return 0 }
    var value: Float = 1
    var ancestor: CALayer? = first
    while let layer = ancestor {
      value *= (layer.presentation() ?? layer).opacity
      ancestor = layer.superlayer
    }
    return value
  }
}

private struct ArrivalMarker: NSViewRepresentable {
  let view: NSView
  func makeNSView(context: Context) -> NSView { view }
  func updateNSView(_ nsView: NSView, context: Context) {}
}
