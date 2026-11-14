import AppKit

/// Measure native glyphs on the fixture's opaque, flat background. Vision supplies only a
/// coarse normalized locator: its line bounds can differ for identical label pixels.
/// This is the same 3% background-contrast cutoff as ReadingFieldKeyTests.leadingEdge.
@MainActor
func textInkBounds(in bitmap: NSBitmapImageRep, near locator: CGRect,
                   pointSize: CGSize) throws -> CGRect {
  let width = bitmap.pixelsWide
  let height = bitmap.pixelsHigh
  let x0 = max(0, Int(ceil(locator.minX * Double(width))))
  let x1 = min(width, Int(floor(locator.maxX * Double(width))))
  let y0 = max(0, Int(floor((1 - locator.maxY) * Double(height))))
  let y1 = min(height, Int(ceil((1 - locator.minY) * Double(height))))
  guard x0 < x1, y0 < y1,
        let background = bitmap.colorAt(x: 0, y: 0)?.usingColorSpace(.deviceRGB)
  else { throw WebKitWaitFailed(description: "Text locator must intersect the bitmap") }
  var ink = CGRect.null
  for y in y0..<y1 {
    for x in x0..<x1 {
      guard let pixel = bitmap.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB)
      else { throw WebKitWaitFailed(description: "Native text pixel has no RGB representation") }
      let contrast = max(abs(pixel.redComponent - background.redComponent),
                         abs(pixel.greenComponent - background.greenComponent),
                         abs(pixel.blueComponent - background.blueComponent))
      if contrast > 0.03 { ink = ink.union(CGRect(x: x, y: y, width: 1, height: 1)) }
    }
  }
  // Reject a clipped locator rather than passing a manufactured partial glyph width.
  guard !ink.isNull, ink.minX > Double(x0), ink.maxX < Double(x1) else {
    throw WebKitWaitFailed(description: "Text locator must contain unclipped horizontal ink")
  }
  let sx = pointSize.width / Double(width)
  let sy = pointSize.height / Double(height)
  return CGRect(x: ink.minX * sx, y: (Double(height) - ink.maxY) * sy,
                width: ink.width * sx, height: ink.height * sy)
}
