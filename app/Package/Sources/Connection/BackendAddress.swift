import Foundation

public struct BackendAddress: Sendable {
  public let url: URL
  public let bearer: String
  public init(url: URL, bearer: String) {
    self.url = url
    self.bearer = bearer
  }
}
