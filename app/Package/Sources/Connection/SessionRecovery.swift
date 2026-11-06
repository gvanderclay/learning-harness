/// Saved reply outcome, separate from a transport disconnect.
public enum SessionRecovery: Sendable, Equatable {
  case none
  case interrupted(TurnID)
  case failed(TurnID)
  case aborted(TurnID)

  public var continuation: TurnID? {
    switch self {
    case .interrupted(let turn), .aborted(let turn): turn
    case .none, .failed: nil
    }
  }
}
