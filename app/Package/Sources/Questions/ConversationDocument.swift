import SwiftUI

/// Stays mounted while the session changes its content, including an empty history.
public struct ConversationDocument: View {
  private let sections: [LessonSection]
  private let disclosureChanged: (String, Bool) -> Void
  private let layoutChanged: (ConversationLayout) -> Void
  @State private var height: CGFloat = 0
  @State private var failure: String?
  @State private var retry = 0

  public init(
    sections: [LessonSection],
    layoutChanged: @escaping (ConversationLayout) -> Void = { _ in },
    disclosureChanged: @escaping (String, Bool) -> Void
  ) {
    self.layoutChanged = layoutChanged
    self.sections = sections
    self.disclosureChanged = disclosureChanged
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ConversationWebView(
        sections: sections, height: $height, failure: $failure,
        retry: retry, disclosureChanged: disclosureChanged, layoutChanged: layoutChanged
      )
      .frame(height: sections.isEmpty ? 0 : height)
      if let failure {
        Text(failure).foregroundStyle(.red)
        Button("Retry content display") { retry += 1 }
      }
    }
  }
}
