import SwiftUI
import WebKit

public struct LessonContent: View {
  private let markdown: String
  @State private var height: CGFloat = 40

  public init(markdown: String) { self.markdown = markdown }

  public var body: some View {
    LessonWebView(markdown: markdown, height: $height)
      .frame(height: height)
      .accessibilityLabel(markdown)
  }
}
