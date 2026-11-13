import AppKit
import SwiftUI
import Testing

@testable import Session

@MainActor
struct ComposerActionButtonTests {
  @Test(arguments: [false, true])
  func disabledDiscIsDimmedOnceAndKeepsItsArrow(dark: Bool) throws {
    let host = NSHostingView(rootView: HStack(spacing: 32) {
      ComposerActionButton(stop: false, enabled: false) {}
      ComposerActionButton(stop: false, enabled: true) {}
      Circle().fill(Color(nsColor: .textColor))
        .frame(width: 28, height: 28)
        .compositingGroup()
        .opacity(0.25)
    }
    .frame(width: 180, height: 60)
    .background(Color(nsColor: .textBackgroundColor)))
    host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    host.frame = NSRect(x: 0, y: 0, width: 180, height: 60)
    host.layoutSubtreeIfNeeded()
    let bitmap = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    func brightness(x: Double, y: Double) throws -> Double {
      let color = try #require(bitmap.colorAt(
        x: Int(x * Double(bitmap.pixelsWide) / 180),
        y: Int(y * Double(bitmap.pixelsHigh) / 60)
      )?.usingColorSpace(.sRGB))
      return (color.redComponent + color.greenComponent + color.blueComponent) / 3
    }
    let canvas = try brightness(x: 5, y: 30)
    let enabled = try brightness(x: 99, y: 30)
    let disabled = try brightness(x: 39, y: 30)
    let arrow = try brightness(x: 30, y: 34)
    let reference = try brightness(x: 159, y: 30)
    // Render the reference in the same color space: sRGB brightness is not linear opacity.
    // 0.03 allows rounding/color conversion, far below the extra plain-style dimming.
    #expect(abs(disabled - reference) < 0.03)
    #expect(abs(enabled - canvas) > 0.7)
    #expect(abs(arrow - canvas) < 0.03)
    #expect(abs(arrow - disabled) > 0.15)
  }
}
