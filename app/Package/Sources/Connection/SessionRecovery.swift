/// Saved reply outcome, separate from a transport disconnect.
public enum SessionRecovery: Sendable, Equatable {
  case none
  case interrupted(TurnID)
  case failed(TurnID)
  case aborted(TurnID)
  case missing(TurnID)
  case stalled(TurnID)
  /// The conclusion is saved but the teacher never started (a crash or shutdown between
  /// the prober's settlement and the handoff). Only an explicit Continue starts it.
  case teacherPending

  public var continuation: TurnID? {
    switch self {
    case .interrupted(let turn), .aborted(let turn), .missing(let turn), .stalled(let turn): turn
    case .none, .failed, .teacherPending: nil
    }
  }

  /// Whether the explicit Continue command is the way forward.
  public var allowsContinue: Bool {
    switch self {
    case .interrupted, .aborted, .missing, .stalled, .teacherPending: true
    case .none, .failed: false
    }
  }
}
