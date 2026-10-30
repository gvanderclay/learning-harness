import Foundation
import OpenAPIRuntime
import OpenAPIURLSession
import SpikeAPI

/// Where the backend is and how to authenticate, read from the launch environment.
public struct BackendConfig: Sendable {
  public var baseURL: URL
  public var token: String

  public init(baseURL: URL, token: String) {
    self.baseURL = baseURL
    self.token = token
  }

  /// LH_BASE_URL (default http://127.0.0.1:4317) and LH_TOKEN.
  public static func fromEnvironment(
    _ environment: [String: String] = ProcessInfo.processInfo.environment
  ) -> BackendConfig? {
    guard let token = environment["LH_TOKEN"], !token.isEmpty else { return nil }
    let url = URL(string: environment["LH_BASE_URL"] ?? "http://127.0.0.1:4317")
    guard let url else { return nil }
    return BackendConfig(baseURL: url, token: token)
  }

  /// A generated client over URLSession. The long request timeout keeps an idle SSE stream open.
  public func makeClient() -> Client {
    let configuration = URLSessionConfiguration.default
    configuration.timeoutIntervalForRequest = 24 * 60 * 60
    let transport = URLSessionTransport(
      configuration: .init(session: URLSession(configuration: configuration))
    )
    return Client(serverURL: baseURL, transport: transport, middlewares: [BearerAuth(token: token)])
  }
}
