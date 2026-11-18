import ShortcutKit
import SwiftUI

/// Stays mounted while the session changes its content, including an empty history.
public struct ConversationDocument: View {
  private let shortcuts: ShortcutStore
  private let sections: [LessonSection]
  private let handoffSection: String?
  private let handoffReady: (String) -> Void
  private let disclosureChanged: (String, Bool) -> Void
  private let reviewLater: (String) -> Void
  private let layoutChanged: (ConversationLayout) -> Void
  @State private var height: CGFloat = 0
  @State private var failure: String?
  @State private var retry = 0

  public init(
    sections: [LessonSection], shortcuts: ShortcutStore = .shared,
    handoffSection: String? = nil, handoffReady: @escaping (String) -> Void = { _ in },
    reviewLater: @escaping (String) -> Void = { _ in },
    layoutChanged: @escaping (ConversationLayout) -> Void = { _ in },
    disclosureChanged: @escaping (String, Bool) -> Void
  ) {
    self.handoffSection = handoffSection
    self.handoffReady = handoffReady
    self.reviewLater = reviewLater
    self.layoutChanged = layoutChanged
    self.shortcuts = shortcuts
    self.sections = sections
    self.disclosureChanged = disclosureChanged
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ConversationWebView(
        shortcuts: shortcuts, sections: sections, handoffSection: handoffSection,
        handoffReady: handoffReady,
        height: $height, failure: $failure,
        retry: retry, reviewLater: reviewLater, disclosureChanged: disclosureChanged,
        layoutChanged: layoutChanged
      )
      .frame(height: sections.isEmpty ? 0 : height)
      if let failure {
        Text(failure).foregroundStyle(.red)
        Button("Retry content display") { retry += 1 }
      }
    }
  }
}
