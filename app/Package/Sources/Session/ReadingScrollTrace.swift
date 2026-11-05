import Foundation

/// Opt-in diagnostics only; never participates in scroll decisions.
@MainActor
final class ReadingScrollTrace {
  #if DEBUG
    private let enabled = ProcessInfo.processInfo.environment["LH_SCROLL_TRACE"] == "1"
      && ProcessInfo.processInfo.environment["LH_SWIFT_INTEGRATION"] == "1"
    private let reader = UUID().uuidString
    private var sequence = 0
  #endif

  func record(_ message: @autoclosure () -> String) {
    #if DEBUG
      guard enabled else { return }
      sequence += 1
      let line = "[reading-scroll] reader=\(reader) sequence=\(sequence) "
        + "uptime=\(ProcessInfo.processInfo.systemUptime) \(message())\n"
      FileHandle.standardError.write(Data(line.utf8))
    #endif
  }
}
