import CryptoKit
import Foundation

public struct SessionID: Hashable, Sendable {
  public let value: String
  public init(_ value: String) { self.value = value }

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
