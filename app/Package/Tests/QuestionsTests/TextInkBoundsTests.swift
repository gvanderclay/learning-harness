import AppKit
import Testing

@testable import WebKitTestSupport

@MainActor
struct TextInkBoundsTests {
  @Test
  func locatorPaddingDoesNotChangeThePixelMeasurement() throws {
    let image = try bitmap(drawInk: true)
    let size = CGSize(width: 80, height: 40)
    let first = try textInkBounds(in: image, near: CGRect(x: 0.1, y: 0.1, width: 0.8, height: 0.8),
                                  pointSize: size)
    let second = try textInkBounds(in: image, near: CGRect(x: 0.2, y: 0.2, width: 0.7, height: 0.6),
                                   pointSize: size)
    #expect(first == CGRect(x: 20, y: 15, width: 40, height: 15))
    #expect(second == first)
  }

  @Test(arguments: [false, true])
  func absentOrHorizontallyClippedInkFails(clipped: Bool) throws {
    let image = try bitmap(drawInk: clipped)
    #expect(throws: WebKitWaitFailed.self) {
      _ = try textInkBounds(in: image, near: CGRect(x: 0.3, y: 0.1, width: 0.5, height: 0.8),
                            pointSize: CGSize(width: 80, height: 40))
    }
  }

  private func bitmap(drawInk: Bool) throws -> NSBitmapImageRep {
    let image = try #require(NSBitmapImageRep(
      bitmapDataPlanes: nil, pixelsWide: 160, pixelsHigh: 80, bitsPerSample: 8,
      samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
      bytesPerRow: 0, bitsPerPixel: 0
    ))
    for y in 0..<80 {
      for x in 0..<160 {
        let inside = drawInk && (40..<120).contains(x) && (20..<50).contains(y)
        let value: CGFloat = inside ? 0 : 1
        image.setColor(NSColor(deviceRed: value, green: value, blue: value, alpha: 1),
                       atX: x, y: y)
      }
    }
    return image
  }
}
