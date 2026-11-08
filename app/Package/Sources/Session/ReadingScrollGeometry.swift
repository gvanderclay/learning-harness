import SwiftUI

enum ReadingScrollGeometry {
  static func measure(_ geometry: ScrollGeometry) -> ReadingScrollState.Geometry {
    // visibleRect already accounts for insets. Mixing containerSize with an
    // inset-adjusted offset counted the titlebar inset twice at the bottom.
    .init(
      offset: geometry.visibleRect.minY,
      content: geometry.contentSize.height,
      viewport: geometry.visibleRect.height,
      topInset: geometry.contentInsets.top
    )
  }
}
