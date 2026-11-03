import Foundation

public enum ConnectionFailure: Error, Sendable {
  case unauthorized, missing
  case invalid(String)
  case conflict(String)
  case unavailable(String)
  case invalidResponse
}
