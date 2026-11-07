import Foundation

/// The learner's app-wide allowed folders: the only places the tutor's read-only file tools
/// can look. Always restricted; an empty list means the tutor reads no learner files.
public struct AllowedFolders: Sendable, Equatable {
  public struct Folder: Sendable, Equatable, Identifiable {
    public enum Status: Sendable, Equatable {
      /// Readable now.
      case available
      /// Missing or unreadable now; kept, and never widened to anything else.
      case unavailable
      /// A sensitive location (credentials, keys, this app's data) the tools always refuse.
      case protected
    }
    public let path: String
    public let status: Status
    public var id: String { path }
    public init(path: String, status: Status) {
      self.path = path
      self.status = status
    }
  }
  public let folders: [Folder]
  /// The saved list cannot be read; file access is blocked until a valid list replaces it.
  public let problem: String?
  public init(folders: [Folder], problem: String? = nil) {
    self.folders = folders
    self.problem = problem
  }
}
