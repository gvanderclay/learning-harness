public enum ShortcutAction: String, CaseIterable, Codable, Sendable {
  case toggleSidebar, newLearning, openSettings, reload, stop
  case send, submitAnswer, openCheck, newline, closeDiagram

  public var title: String {
    switch self {
    case .toggleSidebar: "Toggle Sidebar"
    case .newLearning: "New Learning"
    case .openSettings: "Open Settings"
    case .reload: "Reload Saved Learning"
    case .stop: "Stop Reply"
    case .send: "Send"
    case .submitAnswer: "Submit Answer"
    case .openCheck: "Open Waiting Check"
    case .newline: "Insert Line Break"
    case .closeDiagram: "Close Expanded Diagram"
    }
  }

  var isMenuAction: Bool {
    switch self {
    case .toggleSidebar, .newLearning, .openSettings, .reload, .stop: true
    default: false
    }
  }
}

/// Mutually exclusive local input scopes. Menu equivalents overlap all of them.
public enum ShortcutContext: CaseIterable, Sendable {
  case goal, composer, answer, other, check, diagram
}
