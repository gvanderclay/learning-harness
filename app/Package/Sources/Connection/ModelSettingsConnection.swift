import API
import Foundation

extension BackendConnection {
  public func refreshModelCatalog(force: Bool) async throws -> ModelCatalogRefresh {
    switch try await client.refreshModelCatalog(.init(body: .json(.init(force: force)))) {
    case .ok(let response):
      return .init(providers: try response.body.json.providers.map { provider in
        let status: ModelCatalogRefresh.Status = switch provider.status {
        case .fresh: .fresh
        case .unchanged: .unchanged
        case .updated: .updated
        case .failed: .failed
        }
        return .init(id: provider.provider.rawValue, status: status, added: provider.added)
      })
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .internalServerError(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .serviceUnavailable(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  public func modelsSettings() async throws -> ModelsSettings {
    switch try await client.getModelsSettings(.init()) {
    case .ok(let response): return Self.modelsSettings(try response.body.json)
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .internalServerError(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .serviceUnavailable(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  public func setModelsSettings(_ choices: ModelsSettings.Choices) async throws -> ModelsSettings {
    switch try await client.setModelsSettings(.init(body: .json(.init(
      checker: choices.checker.map(Self.wireSelection),
      reading: choices.reading.map(Self.wireSelection),
      tutor: Self.wireSelection(choices.tutor)
    )))) {
    case .ok(let response): return Self.modelsSettings(try response.body.json)
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .internalServerError(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .serviceUnavailable(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  public func setMistralKey(_ key: String) async throws -> ModelsSettings {
    switch try await client.setMistralKey(.init(body: .json(.init(key: key)))) {
    case .ok(let response): return Self.modelsSettings(try response.body.json)
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .internalServerError(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .serviceUnavailable(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  public func removeMistralKey() async throws -> ModelsSettings {
    switch try await client.removeMistralKey(.init()) {
    case .ok(let response): return Self.modelsSettings(try response.body.json)
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .internalServerError(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .serviceUnavailable(let response): throw ConnectionFailure
      .unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  private static func wireSelection(_ selection: ModelsSettings.Selection) -> Components.Schemas
    .ModelSelection {
    .init(id: selection.id, provider: selection.provider, thinking: selection.thinking)
  }

  private static func modelsSettings(_ wire: Components.Schemas.ModelsSettings) -> ModelsSettings {
    func selection(_ value: Components.Schemas.ModelSelection) -> ModelsSettings.Selection {
      .init(provider: value.provider, id: value.id, thinking: value.thinking)
    }
    func choices(_ value: Components.Schemas.ModelChoices) -> ModelsSettings.Choices {
      .init(
        tutor: selection(value.tutor),
        checker: value.checker.map(selection),
        reading: value.reading.map(selection)
      )
    }
    return ModelsSettings(
      choices: choices(wire.choices),
      defaults: choices(wire.defaults),
      providers: wire.providers.map { .init(
        id: $0.id,
        name: $0.name,
        available: $0.available,
        reason: $0.reason,
        billing: ModelsSettings.Provider.Billing(rawValue: $0.billing.rawValue)
      ) },
      models: wire.models.map { .init(
        provider: $0.provider,
        id: $0.id,
        name: $0.name,
        image: $0.image,
        thinking: $0.thinking,
        defaultThinking: $0.defaultThinking,
        recommended: $0.recommended,
        price: $0.price.map { .init(input: $0.input, output: $0.output) }
      ) },
      problem: wire.problem
    )
  }
}
