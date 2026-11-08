import SwiftUI
import WebKit

/// Which face a fragment is set in (DESIGN.md §Typography): reading text uses the serif;
/// what the learner answers with, such as a question's options, uses the system sans of
/// the native controls around it.
public enum LessonFace: String, Codable, Sendable {
  case reading, answer
}

public struct LessonContent: View {
  private let markdown: String
  private let face: LessonFace
  @State private var height: CGFloat = 40

  public init(markdown: String, face: LessonFace = .reading) {
    self.markdown = markdown
    self.face = face
  }

  public var body: some View {
    LessonWebView(markdown: markdown, face: face, height: $height)
      .frame(height: height)
      .accessibilityLabel(markdown)
  }
}
