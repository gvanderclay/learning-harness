import Connection

/// Where the conversation currently sits on the latest learning map.
///
/// Derived from tagged teacher questions in saved order, never from answers or results, so
/// it carries no mastery or completion. A tag naming a node the latest map does not contain
/// moves nothing (a rewrite may have dropped it), and is kept in history untouched.
struct LearningPosition: Equatable {
  /// Node of the most recent tagged question that exists in the map.
  let current: String?
  /// Nodes of earlier stays, in the order they were left. Not "done".
  let visited: [String]

  static let none = LearningPosition(current: nil, visited: [])

  init(current: String?, visited: [String]) {
    self.current = current
    self.visited = visited
  }

  init(map: LearningMap, tags: [TeachingTag]) {
    let known = Set(map.nodes.map(\.id))
    var stays: [String] = []
    for tag in tags where known.contains(tag.nodeID) && stays.last != tag.nodeID {
      stays.append(tag.nodeID)
    }
    current = stays.last
    var seen = Set<String>()
    visited = stays.dropLast().filter { seen.insert($0).inserted }
  }
}
