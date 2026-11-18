import SwiftUI

/// A temporary status above the reading surface, never a second mutation entry point.
public struct CourseRemovalStatusView: View {
  private let message: String?
  private let activity: String?
  private let reload: (() -> Void)?
  private let dismiss: () -> Void

  public init(message: String?, activity: String?, reload: (() -> Void)?,
              dismiss: @escaping () -> Void) {
    self.message = message
    self.activity = activity
    self.reload = reload
    self.dismiss = dismiss
  }

  public var body: some View {
    if activity != nil || message != nil {
      VStack(alignment: .leading, spacing: 8) {
        if let activity {
          ProgressView(activity).controlSize(.small)
        } else if let message {
          Text(message)
            .fixedSize(horizontal: false, vertical: true)
          if let reload {
            Button("Reload Courses", action: reload)
          } else {
            Button("Dismiss", action: dismiss)
              .buttonStyle(.borderless)
          }
        }
      }
      .font(.system(size: 14))
      .frame(maxWidth: 980, alignment: .leading)
      .padding(.horizontal, 28)
      .padding(.vertical, 12)
      .frame(maxWidth: .infinity)
      Divider()
    }
  }
}
