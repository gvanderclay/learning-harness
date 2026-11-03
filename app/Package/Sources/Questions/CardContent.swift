import Foundation

public enum CardContent: Sendable, Equatable {
  case probe(text: String, details: String?, options: [CardOption], multiSelect: Bool)
  case recall(text: String, details: String?)
  case ask(text: String, details: String?, options: [CardOption], multiSelect: Bool)

  var options: [CardOption] {
    switch self {
    case .probe(_, _, let options, _), .ask(_, _, let options, _): options
    case .recall: []
    }
  }
  var multiSelect: Bool {
    switch self {
    case .probe(_, _, _, let multi), .ask(_, _, _, let multi): multi
    case .recall: false
    }
  }
  var text: String {
    switch self {
    case .probe(let text, _, _, _), .ask(let text, _, _, _), .recall(let text, _): text
    }
  }
  var details: String? {
    switch self {
    case .probe(_, let details, _, _), .ask(_, let details, _, _), .recall(_, let details): details
    }
  }
}
