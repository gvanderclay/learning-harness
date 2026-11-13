import SwiftUI

struct WorkingStatusView: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let status: String
  let working: Bool

  var body: some View {
    if working && !reduceMotion {
      TimelineView(.animation(minimumInterval: 1.0 / 60)) { context in
        let time = context.date.timeIntervalSinceReferenceDate
        HStack(spacing: 8) {
          Circle().fill(.secondary).frame(width: 6, height: 6)
            .opacity(Self.dotOpacity(at: time))
          Text(status)
            .foregroundStyle(.secondary)
            .overlay {
              GeometryReader { geometry in
                let phase = time.truncatingRemainder(dividingBy: 1.8) / 1.8
                LinearGradient(colors: [.clear, .primary.opacity(0.35), .clear],
                               startPoint: .leading, endPoint: .trailing)
                  .frame(width: geometry.size.width * 0.4)
                  .offset(x: geometry.size.width * (phase * 1.4 - 0.4))
              }
              .mask(Text(status))
              .accessibilityHidden(true)
            }
        }
      }
      .font(.system(size: 14))
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(status)
    } else {
      HStack(spacing: 8) {
        if working {
          Circle().fill(.secondary).frame(width: 6, height: 6).accessibilityHidden(true)
        }
        Text(status).foregroundStyle(.secondary)
      }
      .font(.system(size: 14))
    }
  }

  /// Hermes components/ui/status-pulse.tsx:5–6, 127–139: finite 400 ms beat / 5 s.
  /// The owner's approved variant lowers the midpoint to .35 instead of upstream's .5.
  static func dotOpacity(at time: TimeInterval) -> Double {
    let phase = time.truncatingRemainder(dividingBy: 5)
    guard phase < 0.4 else { return 1 }
    return 1 - 0.65 * (1 - cos(phase / 0.4 * 2 * .pi)) / 2
  }
}
