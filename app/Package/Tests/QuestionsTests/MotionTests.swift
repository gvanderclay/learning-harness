import SwiftUI
import Testing

@testable import Questions

struct MotionTests {
  @Test
  func arrivalIsAShortSystemCurveWhenMotionIsAllowed() {
    #expect(Motion.arrivalAnimation(reduceMotion: false) == .smooth(duration: Motion.duration))
    #expect((0.15...0.25).contains(Motion.duration))
  }

  @Test
  func reduceMotionTurnsArrivalOff() {
    #expect(Motion.arrivalAnimation(reduceMotion: true) == nil)
  }
}
