import SwiftUI

/// The Help menu and entry disclosure use the same capability account.
public struct TutorHelpView: View {
  public init() {}

  public var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text("How the tutor works")
        .font(.system(size: 22, weight: .medium))
      Text(LearningIntroductionView.capabilityDetails)
        .font(.system(size: 16))
        .textSelection(.enabled)
    }
    .padding(28)
    .frame(width: 520, alignment: .leading)
    .fixedSize(horizontal: false, vertical: true)
  }
}
