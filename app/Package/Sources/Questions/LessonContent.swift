import SwiftUI
import WebKit

/// Which face a fragment is set in (DESIGN.md §Typography): reading text uses the serif;
/// what the learner answers with, such as a question's options, uses the system sans of
/// the native controls around it.
public enum LessonFace: String, Codable, Sendable {
  case reading, answer
}

public struct LessonContent: View {
  @Environment(\.self) private var environment
  @Environment(\.lessonSurface) private var surface
  private let markdown: String
  private let face: LessonFace
  private let onReady: (@MainActor () -> Void)?
  /// One line of 16 pt text at the page's 1.5 line height, so a one-line fragment doesn't
  /// reserve extra space that collapses once WebKit measures it (48 pt for a stem and two
  /// options, which moved the reader after an answer).
  @State private var height: CGFloat = 24

  public init(markdown: String, face: LessonFace = .reading,
              onReady: (@MainActor () -> Void)? = nil) {
    self.markdown = markdown
    self.face = face
    self.onReady = onReady
  }

  private var resolvedSurface: Color.Resolved? {
    guard face == .answer, let surface else { return nil }
    let ink = surface.resolve(in: environment)
    let canvas = Color(nsColor: .textBackgroundColor).resolve(in: environment)
    let alpha = ink.opacity
    return .init(red: ink.red * alpha + canvas.red * (1 - alpha),
                 green: ink.green * alpha + canvas.green * (1 - alpha),
                 blue: ink.blue * alpha + canvas.blue * (1 - alpha))
  }

  public var body: some View {
    LessonWebView(markdown: markdown, face: face, surface: resolvedSurface, height: $height,
                  onReady: onReady)
      .frame(height: height)
      .accessibilityLabel(markdown)
  }
}
