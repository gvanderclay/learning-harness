import CryptoKit
import Foundation

public struct SessionID: Hashable, Sendable {
  public let value: String
  public init(_ value: String) { self.value = value }

  /// Learning records carry the tagged namespace; untagged legacy IDs are not supported.
  public var isValid: Bool {
    guard value.hasPrefix("learning_") else { return false }
    let hex = value.dropFirst(9)
    return hex.utf8.count == 32 &&
      hex.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
  }

  /// The tagged domain is independent of any later lab association. UUID spelling
  /// is exactly the string sent by BackendConnection.createLearning.
  public static func forLearningCreation(createID: UUID) throws -> Self {
    let encoder = JSONEncoder()
    encoder.outputFormatting = .withoutEscapingSlashes
    let bytes = try encoder.encode(["learning", createID.uuidString])
    let hash = SHA256.hash(data: bytes)
    return Self("learning_" + hash.prefix(16).map { String(format: "%02x", $0) }.joined())
  }
}
