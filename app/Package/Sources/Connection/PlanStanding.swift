import Foundation

/// The backend's own reckoning of where the conversation sits on the latest saved map.
/// Authoritative at the moment it is sent; it counts every tagged teacher question the
/// backend saw, including ones that never became a valid card. Position only: no mastery.
public struct PlanStanding: Sendable, Equatable {
  /// History ID of the map this standing refers to.
  public let mapID: String
  public let position: String?
  public let visited: [String]
  public init(mapID: String, position: String?, visited: [String]) {
    self.mapID = mapID
    self.position = position
    self.visited = visited
  }
}
