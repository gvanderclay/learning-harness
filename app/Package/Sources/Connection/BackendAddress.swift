import Foundation

public struct BackendAddress: Sendable {
  public let url: URL
  public let bearer: String
  public init(url: URL, bearer: String) {
    self.url = url
    self.bearer = bearer
  }

  /// The loopback backend `just app` or `just app-live` launched, from LH_BASE_URL and LH_TOKEN.
  public init?(environment: [String: String]) {
    guard let token = environment["LH_TOKEN"], !token.isEmpty,
          let url = URL(string: environment["LH_BASE_URL"] ?? ""),
          url.scheme == "http", url.host == "127.0.0.1"
    else { return nil }
    self.init(url: url, bearer: token)
  }
}
