import CryptoKit
import Foundation

public struct SessionID: Hashable, Sendable {
  public let value: String
  public init(_ value: String) { self.value = value }

  /// New goal-first learning records carry the tagged namespace.
  public var isLearning: Bool { value.hasPrefix("learning_") }

  public var isValid: Bool {
    let hex = value.hasPrefix("learning_") ? String(value.dropFirst(9)) : value
    return hex.utf8.count == 32 &&
      hex.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
  }

  /// The tagged domain is independent of any later lab association. UUID spelling
  /// is exactly the string sent by BackendConnection, as in the legacy identity.
  public static func forLearningCreation(createID: UUID) throws -> Self {
    let encoder = JSONEncoder()
    encoder.outputFormatting = .withoutEscapingSlashes
    let bytes = try encoder.encode(["learning", createID.uuidString])
    let hash = SHA256.hash(data: bytes)
    return Self("learning_" + hash.prefix(16).map { String(format: "%02x", $0) }.joined())
  }

  /// Mirrors packages/record/src/ids.ts sessionIdFor for the UUID string sent by
  /// BackendConnection.create. Real generated-client integration checks parity.
  public static func forCreation(lab: String, createID: UUID) throws -> Self {
    let encoder = JSONEncoder()
    encoder.outputFormatting = .withoutEscapingSlashes
    let bytes = try encoder.encode([lab, createID.uuidString])
    let hash = SHA256.hash(data: bytes)
    return Self(hash.prefix(16).map { String(format: "%02x", $0) }.joined())
  }
}
