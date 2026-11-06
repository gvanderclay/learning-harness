import Connection

/// Mermaid source for a saved map, built here from its validated nodes and edges so the
/// text is always renderable. Synthetic node names keep reserved words and odd characters
/// in plan ids out of Mermaid's grammar.
enum LearningMapDiagram {
  static func source(_ map: LearningMap, current: String? = nil) -> String {
    var names: [String: String] = [:]
    var lines = ["graph TD"]
    for (index, node) in map.nodes.enumerated() where names[node.id] == nil {
      let name = "n\(index)"
      names[node.id] = name
      lines.append("  \(name)[\"\(label(node.title))\"]")
    }
    var seen = Set<String>()
    for edge in map.edges {
      guard let from = names[edge.from], let to = names[edge.to], from != to,
            seen.insert("\(from)>\(to)").inserted else { continue }
      lines.append("  \(from) --> \(to)")
    }
    if let current, let name = names[current] {
      lines.append("  classDef current stroke-width:4px,font-weight:bold")
      lines.append("  class \(name) current")
    }
    return lines.joined(separator: "\n")
  }

  /// Entity-escape everything Mermaid or the Markdown fence could read as syntax.
  static func label(_ title: String) -> String {
    var result = ""
    for character in title {
      switch character {
      case "#": result += "#35;"
      case "\"": result += "#quot;"
      case "<": result += "#lt;"
      case ">": result += "#gt;"
      case "`": result += "#96;"
      case "\n", "\r", "\t": result += " "
      default: result.append(character)
      }
    }
    let trimmed = result.trimmingCharacters(in: .whitespaces)
    return trimmed.isEmpty ? "Untitled" : trimmed
  }

  static func fenced(_ map: LearningMap, current: String? = nil) -> String {
    "```mermaid\n\(source(map, current: current))\n```"
  }
}
