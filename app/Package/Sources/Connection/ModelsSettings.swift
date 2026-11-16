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
    public enum Billing: String, Sendable { case plan, perUse = "per-use", cli }
    public let id: String
    public let name: String
    public let available: Bool
    public let reason: String?
    public let billing: Billing?
    public init(
      id: String,
      name: String,
      available: Bool,
      reason: String? = nil,
      billing: Billing? = nil
    ) {
      self.id = id
      self.name = name
      self.available = available
      self.reason = reason
      self.billing = billing
    }
  }
  public struct CatalogModel: Sendable, Equatable, Identifiable {
    public struct Price: Sendable, Equatable {
      public let input: Double
      public let output: Double
      public init(input: Double, output: Double) { self.input = input; self.output = output }
    }
    public let provider: String
    public let id: String
    public let name: String
    public let image: Bool
    public let thinking: [String]
    public let defaultThinking: String
    public let recommended: Bool
    /// USD per million tokens, from the installed provider catalog; not a usage meter.
    public let price: Price?
    public var key: String { provider + "/" + id }
    public init(provider: String, id: String, name: String, image: Bool, thinking: [String],
                defaultThinking: String? = nil, recommended: Bool = false, price: Price? = nil) {
      self.provider = provider
      self.id = id
      self.name = name
      self.image = image
      self.thinking = thinking
      self.defaultThinking = defaultThinking ?? thinking.first ?? "off"
      self.recommended = recommended
      self.price = price
    }
  }
  public let choices: Choices
  public let defaults: Choices
  public let providers: [Provider]
  public let models: [CatalogModel]
  public let problem: String?
  public init(
    choices: Choices, defaults: Choices? = nil,
    providers: [Provider], models: [CatalogModel], problem: String? = nil
  ) {
    self.choices = choices
    self.defaults = defaults ?? choices
    self.providers = providers
    self.models = models
    self.problem = problem
  }
}
