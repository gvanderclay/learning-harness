import Foundation

/// Non-secret app-wide model choices. An absent auxiliary choice follows the tutor.
public struct ModelsSettings: Sendable, Equatable {
  public struct Selection: Sendable, Equatable {
    public var provider: String
    public var id: String
    public var thinking: String
    public var key: String { provider + "/" + id }
    public init(provider: String, id: String, thinking: String) {
      self.provider = provider
      self.id = id
      self.thinking = thinking
    }
  }
  public struct Choices: Sendable, Equatable {
    public var tutor: Selection
    public var checker: Selection?
    public var reading: Selection?
    public init(tutor: Selection, checker: Selection? = nil, reading: Selection? = nil) {
      self.tutor = tutor
      self.checker = checker
      self.reading = reading
    }
  }
  public struct Provider: Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let available: Bool
    public let reason: String?
    public init(id: String, name: String, available: Bool, reason: String? = nil) {
      self.id = id
      self.name = name
      self.available = available
      self.reason = reason
    }
  }
  public struct CatalogModel: Sendable, Equatable, Identifiable {
    public let provider: String
    public let id: String
    public let name: String
    public let image: Bool
    public let thinking: [String]
    public var key: String { provider + "/" + id }
    public init(provider: String, id: String, name: String, image: Bool, thinking: [String]) {
      self.provider = provider
      self.id = id
      self.name = name
      self.image = image
      self.thinking = thinking
    }
  }
  public let choices: Choices
  public let providers: [Provider]
  public let models: [CatalogModel]
  public let problem: String?
  public init(
    choices: Choices,
    providers: [Provider],
    models: [CatalogModel],
    problem: String? = nil
  ) {
    self.choices = choices
    self.providers = providers
    self.models = models
    self.problem = problem
  }
}
