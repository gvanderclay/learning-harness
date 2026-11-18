public struct ModelCatalogRefresh: Sendable, Equatable {
  public enum Status: Sendable, Equatable { case fresh, unchanged, updated, failed }

  public struct Provider: Sendable, Equatable {
    public let id: String
    public let status: Status
    public let added: Int

    public init(id: String, status: Status, added: Int) {
      self.id = id
      self.status = status
      self.added = added
    }
  }

  public let providers: [Provider]
  public init(providers: [Provider]) { self.providers = providers }
}
