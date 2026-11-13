import SwiftUI

/// Center the introduction, not its transient recovery. A pending Start can add actions
/// below the goal without moving the field while the learner is waiting.
struct EntryContentLayout: Layout {
  var minimumHeight: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    guard subviews.count == 2 else { return .zero }
    let width = proposal.width ?? subviews[0].sizeThatFits(.unspecified).width
    let proposed = ProposedViewSize(width: width, height: nil)
    let main = subviews[0].sizeThatFits(proposed)
    let recovery = subviews[1].sizeThatFits(proposed)
    let top = max(0, (minimumHeight - main.height) / 2)
    return CGSize(width: width, height: max(minimumHeight,
                                            top + main
                                              .height +
                                              (recovery.height > 0 ? 12 + recovery.height : 0)))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews,
                     cache: inout ()) {
    guard subviews.count == 2 else { return }
    let proposed = ProposedViewSize(width: bounds.width, height: nil)
    let main = subviews[0].sizeThatFits(proposed)
    let top = max(0, (minimumHeight - main.height) / 2)
    subviews[0].place(at: .init(x: bounds.minX, y: bounds.minY + top),
                      anchor: .topLeading, proposal: proposed)
    subviews[1].place(at: .init(x: bounds.minX, y: bounds.minY + top + main.height + 12),
                      anchor: .topLeading, proposal: proposed)
  }
}
