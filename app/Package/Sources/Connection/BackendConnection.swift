import API
import Foundation
import OpenAPIRuntime
import OpenAPIURLSession

public actor BackendConnection {
  private let client: any APIProtocol

  public init(address: BackendAddress) {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = 60
    configuration.timeoutIntervalForResource = 24 * 60 * 60
    client = Client(
      serverURL: address.url,
      transport: URLSessionTransport(
        configuration: .init(session: URLSession(configuration: configuration))
      ),
      middlewares: [BearerAuth(token: address.bearer)]
    )
  }

  init(client: any APIProtocol) { self.client = client }

  public func awaitReadiness() async throws {
    for attempt in 0..<20 {
      try Task.checkCancellation()
      switch try await client.health(.init()) {
      case .ok(let response):
        if try response.body.json.ready { return }
      case .serviceUnavailable: break
      case .undocumented: throw ConnectionFailure.invalidResponse
      }
      if attempt < 19 { try await Task.sleep(for: .milliseconds(250)) }
    }
    throw ConnectionFailure.unavailable("Backend is not ready.")
  }

  public func catalog() async throws -> LabCatalog {
    switch try await client.listLabs(.init()) {
    case .ok(let response):
      let wire = try response.body.json
      return LabCatalog(
        storeID: wire.config.storeId,
        mechanics: wire.config.mechanics.value1 != nil ? .choice : .recall,
        labs: wire.labs.map { lab in
          .init(id: lab.id, name: lab.name, goal: lab.goal,
                sessions: lab.sessions.map { saved in
                  .init(id: SessionID(saved.id),
                        mechanics: saved.mechanics.value1 != nil ? .choice : .recall,
                        completed: saved.phase.value1 == nil, createdAt: saved.createdAt,
                        updatedAt: saved.updatedAt, revision: saved.revision)
                }, unavailableSessions: lab.unavailableSessions)
        },
        learningSessions: try wire.learningSessions.map { saved in
          .init(id: SessionID(saved.id),
                mechanics: saved.mechanics.value1 != nil ? .choice : .recall,
                completed: saved.phase.value1 == nil, createdAt: saved.createdAt,
                updatedAt: saved.updatedAt, title: saved.title, revision: saved.revision,
                waiting: try saved.waiting.map {
                  switch ($0.value1, $0.value2, $0.value3) {
                  case (.answer?, nil, nil): .answer
                  case (nil, .reply?, nil): .reply
                  case (nil, nil, .retry?): .retry
                  default: throw ConnectionFailure.invalidResponse
                  }
                })
        }, unavailableLearningSessions: wire.unavailableLearningSessions
      )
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

  /// Checks acceptance of the exact payload without replaying it or continuing a saved turn.
  public func commandAccepted(_ session: SessionID, id: CommandID,
                              action: SessionAction) async throws -> Bool {
    try validate(session)
    switch try await client.checkCommand(.init(path: .init(id: session.value),
                                               body: .json(.init(
                                                 action: WireMapping.action(action),
                                                 id: id.value.uuidString
                                               )))) {
    case .ok(let response): return try response.body.json.accepted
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

  public func create(lab: String, recall: Bool, createID: UUID) async throws -> SessionID {
    let mechanics: Components.Schemas.CreateSession.mechanicsPayload =
      recall ? .init(value2: .recall) : .init(value1: .choice)
    switch try await client.createSession(
      .init(
        body: .json(
          .init(
            createId: createID.uuidString, lab: lab, mechanics: mechanics
          )
        )
      )
    )
    {
    case .created(let response): return SessionID(try response.body.json.id)
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .internalServerError(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .serviceUnavailable(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  public func createLearning(recall: Bool, createID: UUID) async throws -> SessionID {
    let mechanics: Components.Schemas.CreateLearningSession.mechanicsPayload =
      recall ? .init(value2: .recall) : .init(value1: .choice)
    switch try await client.createLearningSession(
      .init(body: .json(.init(createId: createID.uuidString, mechanics: mechanics)))
    ) {
    case .created(let response): return SessionID(try response.body.json.id)
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .internalServerError(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .serviceUnavailable(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  public func open(_ session: SessionID) async throws -> SessionSnapshot {
    try validate(session)
    switch try await client.openSession(.init(path: .init(id: session.value))) {
    case .ok(let response): return try WireMapping.snapshot(response.body.json)
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .internalServerError(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .serviceUnavailable(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  public func submit(_ session: SessionID, id: CommandID, action: SessionAction) async throws
    -> Acceptance
  {
    try validate(session)
    switch try await client.submitCommand(
      .init(
        path: .init(id: session.value),
        body: .json(.init(action: WireMapping.action(action), id: id.value.uuidString))
      )
    )
    {
    case .accepted(let response):
      let receipt = try response.body.json
      guard UUID(uuidString: receipt.id) == id.value else {
        throw ConnectionFailure.invalidResponse
      }
      return Acceptance(command: id, revision: receipt.revision)
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .internalServerError(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .serviceUnavailable(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  public func allowedFolders() async throws -> AllowedFolders {
    switch try await client.getAllowedFolders(.init()) {
    case .ok(let response): return try WireMapping.allowedFolders(response.body.json)
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .internalServerError(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .serviceUnavailable(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  /// Replaces the whole list with these absolute paths.
  public func setAllowedFolders(_ paths: [String]) async throws -> AllowedFolders {
    switch try await client.setAllowedFolders(.init(body: .json(.init(folders: paths)))) {
    case .ok(let response): return try WireMapping.allowedFolders(response.body.json)
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .internalServerError(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .serviceUnavailable(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  public func pdfModel() async throws -> PdfModelStatus {
    switch try await client.getPdfModel(.init()) {
    case .ok(let response): return try WireMapping.pdfModel(response.body.json)
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .internalServerError(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .serviceUnavailable(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }
  public func startPdfModel(id: String,
                            model: PdfModelStatus.Identity) async throws -> PdfModelStatus {
    switch try await client.startPdfModel(.init(body: .json(.init(
      id: id,
      revision: model.revision,
      sha256: model.sha256
    )))) {
    case .accepted(let response): return try WireMapping.pdfModel(response.body.json)
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .internalServerError(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .serviceUnavailable(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }
  public func cancelPdfModel(id: String) async throws -> PdfModelStatus {
    switch try await client.cancelPdfModel(.init(body: .json(.init(id: id)))) {
    case .accepted(let response): return try WireMapping.pdfModel(response.body.json)
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .internalServerError(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .serviceUnavailable(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  public func abort(_ session: SessionID) async throws {
    try validate(session)
    switch try await client.abortSession(.init(path: .init(id: session.value))) {
    case .accepted: return
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .internalServerError(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .serviceUnavailable(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  public func watch(_ session: SessionID) async throws -> AsyncThrowingStream<
    SessionUpdate, any Error
  > {
    try validate(session)
    let (stream, continuation) = AsyncThrowingStream<SessionUpdate, any Error>.makeStream(
      bufferingPolicy: .bufferingOldest(256)
    )
    let task = Task {
      do {
        for attempt in 0..<2 {
          do {
            let body = try await eventBody(session)
            var first = true
            for try await event in body.asDecodedServerSentEventsWithJSONData(
              of: Components.Schemas.StreamEvent.self
            )
            {
              try Task.checkCancellation()
              guard let data = event.data else { continue }
              let update = try WireMapping.update(data)
              if first {
                guard case .restored(let snapshot) = update, snapshot.id == session else {
                  throw ConnectionFailure.invalidResponse
                }
                first = false
              }
              switch continuation.yield(update) {
              case .enqueued: break
              case .dropped:
                throw ConnectionFailure.unavailable(
                  "The event reader fell behind. Reconnect to restore history."
                )
              case .terminated: return
              @unknown default: throw ConnectionFailure.invalidResponse
              }
            }
            try Task.checkCancellation()
            throw ConnectionFailure.unavailable("The event stream closed.")
          } catch {
            try Task.checkCancellation()
            guard attempt == 0 else { throw error }
            continuation
              .yield(.connectionInterrupted(message: "Connection interrupted. Restoring history…"))
          }
        }
        continuation.finish()
      } catch {
        continuation.finish(throwing: error)
      }
    }
    continuation.onTermination = { _ in task.cancel() }
    return stream
  }

  private func eventBody(_ session: SessionID) async throws -> HTTPBody {
    switch try await client.streamEvents(.init(path: .init(id: session.value))) {
    case .ok(let response): return try response.body.text_event_hyphen_stream
    case .badRequest(let response): throw ConnectionFailure.invalid(try response.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let response): throw ConnectionFailure.conflict(try response.body.json.message)
    case .unprocessableContent(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .internalServerError(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .serviceUnavailable(let response):
      throw ConnectionFailure.unavailable(try response.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }

  private func validate(_ session: SessionID) throws {
    guard session.isValid else { throw ConnectionFailure.invalid("Invalid session identifier.") }
  }
}
