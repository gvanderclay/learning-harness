#if DEBUG
  import SwiftUI

  /// Debug-only scroll steps for background accessibility automation. SwiftUI's scroll view
  /// exposes no AX scroll area here, and a window on a hidden AeroSpace workspace can't take
  /// wheel events, so agents press these instead. Each moves the reading position like a reader
  /// would: `ReadingScrollState` sees movement it did not issue and treats it as navigation.
  enum ReadingAutomationScroll: String, CaseIterable, Identifiable {
    case top = "Scroll to top"
    case pageUp = "Scroll up a page"
    case pageDown = "Scroll down a page"
    case bottom = "Scroll to bottom"

    var id: Self { self }

    /// The visible-rect offset to move to, or nil before the first layout.
    func target(_ geometry: ReadingScrollState.Geometry?, topInset: Double = 0) -> Double? {
      guard let geometry else { return nil }
      // The caller adds the inset for ScrollPosition. At the true top its y
      // must be zero, preserving the reading column's 32 pt of top padding.
      let minimum = -topInset
      let page = geometry.viewport * 0.9
      let next: Double = switch self {
      case .top: minimum
      case .pageUp: geometry.offset - page
      case .pageDown: geometry.offset + page
      case .bottom: geometry.maximum
      }
      return min(geometry.maximum, max(minimum, next))
    }
  }

  /// Accessibility-only buttons: invisible, not hit-testable, present in the AX tree.
  struct ReadingAutomationControls: View {
    let perform: (ReadingAutomationScroll) -> Void

    var body: some View {
      HStack(spacing: 0) {
        ForEach(ReadingAutomationScroll.allCases) { step in
          Color.clear
            .frame(width: 1, height: 1)
            .accessibilityElement()
            .accessibilityLabel(step.rawValue)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { perform(step) }
        }
      }
      .allowsHitTesting(false)
    }
  }
#endif
