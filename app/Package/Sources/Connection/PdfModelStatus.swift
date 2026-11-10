import Foundation

public struct PdfModelStatus: Sendable, Equatable {
  public struct Identity: Sendable, Equatable {
    public let name: String
    public let estimatedBytes: Int
    public let repo: String
    public let revision: String
    public let sha256: String
    public init(name: String, estimatedBytes: Int, repo: String, revision: String, sha256: String) {
      self.name = name; self.estimatedBytes = estimatedBytes; self.repo = repo
      self.revision = revision; self.sha256 = sha256
    }
  }
  public enum State: String, Sendable, Equatable {
    case missing, verifying, downloading, ready, failed, cancelled
  }
  public let model: Identity
  public let state: State
  public let operationID: String?
  public let error: String?
  public var pending: Bool { state == .verifying || state == .downloading }
  public init(model: Identity, state: State, operationID: String? = nil, error: String? = nil) {
    self.model = model; self.state = state; self.operationID = operationID; self.error = error
  }
}
