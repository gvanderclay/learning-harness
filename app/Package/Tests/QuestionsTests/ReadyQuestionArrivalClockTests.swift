import AppKit
import SwiftUI
import Synchronization
import Testing

@testable import Questions

/// Drive the real modifier's animation at explicit times, not at a sampled wall-clock frame.
/// SwiftUI supplies AnimationContext to CustomAnimation; no private hosting/clock API is used.
@Suite(.serialized)
@MainActor
struct ReadyQuestionArrivalClockTests {
  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func arrivalSiteAnimatesPaintUnlessMotionIsReduced(reduced: Bool) async throws {
    let clock = ArrivalAnimationClock()
    let marker = NSView()
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 200, height: 200),
                          styleMask: [.titled], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let host = NSHostingView(rootView: ArrivalClockMarker(view: marker)
      .frame(width: 80, height: 40)
      .modifier(ReadyQuestionArrival(ready: true, reduceMotion: reduced,
                                     animationTransform: { Animation(ClockedArrival(base: $0,
                                                                                    clock: clock))
                                     }))
      .frame(width: 200, height: 200, alignment: .topLeading))
    host.frame.size = .init(width: 200, height: 200)
    window.contentView = host
    defer {
      clock.advance(to: .end)
      window.contentView = nil
      window.close()
    }
    host.layoutSubtreeIfNeeded()
    CATransaction.flush()
    try #require(marker.superview != nil)
    let waitingSize = host.fittingSize

    if reduced {
      try await render(host, until: { opacity(marker) > 0.99 })
      #expect(clock.samples.isEmpty, "Reduce Motion must bypass the animation at this site")
    } else {
      try await render(host, until: { !clock.samples.isEmpty })
      #expect(opacity(marker) == 0)
      clock.advance(to: .middle)
      try await render(host, until: { opacity(marker) > 0.01 && opacity(marker) < 0.99 })
      #expect(host.fittingSize == waitingSize)
      #expect(clock.samples.allSatisfy { $0 == .smooth(duration: Motion.duration) })
      clock.advance(to: .end)
      try await render(host, until: { opacity(marker) > 0.99 })
    }
    #expect(host.fittingSize == waitingSize)
    #expect(marker.frame.size == .init(width: 80, height: 40))
    #expect(window.isVisible == false)
    #expect(window.isKeyWindow == false)
  }

  private func render(_ host: NSView, until predicate: () -> Bool) async throws {
    let deadline = ContinuousClock.now + .seconds(8)
    while !predicate() {
      try #require(ContinuousClock.now < deadline,
                   "The explicitly selected animation frame must render")
      host.layoutSubtreeIfNeeded()
      CATransaction.flush()
      await withCheckedContinuation { continuation in
        DispatchQueue.main.async { continuation.resume() }
      }
    }
  }

  private func opacity(_ view: NSView) -> Float {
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

private final class ArrivalAnimationClock: Sendable {
  enum Frame { case start, middle, end }
  struct State {
    var frame = Frame.start
    var samples: [Animation] = []
  }
  private let state = Mutex(State())
  var samples: [Animation] { state.withLock { $0.samples } }
  func advance(to frame: Frame) { state.withLock { $0.frame = frame } }
  func sample(_ animation: Animation) -> Frame {
    state.withLock {
      $0.samples.append(animation)
      return $0.frame
    }
  }
}

private struct ClockedArrival: CustomAnimation {
  let base: Animation
  let clock: ArrivalAnimationClock

  func animate<V: VectorArithmetic>(
    value: V, time: TimeInterval, context: inout AnimationContext<V>
  ) -> V? {
    switch clock.sample(base) {
    case .start: return value.scaled(by: 0)
    case .middle: return base.animate(value: value, time: Motion.duration / 2, context: &context)
    case .end: return nil
    }
  }
  static func == (lhs: Self, rhs: Self) -> Bool {
    lhs.base == rhs.base && lhs.clock === rhs.clock
  }
  func hash(into hasher: inout Hasher) {
    hasher.combine(base)
    hasher.combine(ObjectIdentifier(clock))
  }
}

private struct ArrivalClockMarker: NSViewRepresentable {
  let view: NSView
  func makeNSView(context: Context) -> NSView { view }
  func updateNSView(_ nsView: NSView, context: Context) {}
}
