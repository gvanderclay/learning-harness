import API
import Foundation

extension BackendConnection {
  public func reviewInbox() async throws -> ReviewBank.Inbox {
    switch try await client.listReview(.init()) {
    case .ok(let response):
      let wire = try response.body.json
      return try .init(items: wire.items.map(Self.reviewItem),
                       pending: wire.pending.map(Self.reviewPending))
    case .badRequest(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let r): throw ConnectionFailure.conflict(try r.body.json.message)
    case .unprocessableContent(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .internalServerError(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .serviceUnavailable(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }
  public func review(_ command: ReviewBank.Command) async throws -> ReviewBank.Outcome {
    let wire: Components.Schemas.ReviewCommand
    switch command {
    case .enroll(let id, let session, let question):
      wire = .init(value1: .init(id: id, kind: .enroll, questionId: question,
                                 sessionId: session.value))
    case .start(let id, let item, let version):
      wire = .init(value2: .init(id: id, itemId: item, kind: .start, version: version))
    case .answer(let id, let attempt, let version, let input):
      wire = .init(value3: .init(answer: Self.reviewInput(input), attemptId: attempt, id: id,
                                 kind: .answer, version: version))
    case .suspend(let id, let item, let version, let reason):
      wire = .init(value4: .init(id: id, itemId: item, kind: .suspend, reason: reason,
                                 version: version))
    }
    switch try await client.reviewCommand(.init(body: .json(wire))) {
    case .ok(let response):
      let result = try response.body.json
      switch (result.value1, result.value2, result.value3) {
      case (.some(let r), nil, nil): return .item(Self.reviewItem(r.item))
      case (nil, .some(let r), nil): return try .pending(Self.reviewPending(r.attempt))
      case (nil, nil, .some(let r)):
        return try .result(attempt: r.attemptId, item: Self.reviewItem(r.item),
                           answer: WireMapping.answer(r.answer),
                           reveal: WireMapping.reveal(r.reveal))
      default: throw ConnectionFailure.invalidResponse
      }
    case .badRequest(let r): throw ConnectionFailure.invalid(try r.body.json.message)
    case .unauthorized: throw ConnectionFailure.unauthorized
    case .notFound: throw ConnectionFailure.missing
    case .conflict(let r): throw ConnectionFailure.conflict(try r.body.json.message)
    case .unprocessableContent(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .internalServerError(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .serviceUnavailable(let r): throw ConnectionFailure.unavailable(try r.body.json.message)
    case .undocumented: throw ConnectionFailure.invalidResponse
    }
  }
  private static func reviewInput(_ input: LearnerInput) -> Components.Schemas.AnswerInput {
    switch input {
    case .skip: return .init(value1: .init(kind: .skip))
    case .submit(let values, let dontKnow, let text, let other, let confidence, let thinking,
                 let reading):
      return .init(value2: .init(confidence: confidence.map(Double.init), dontKnow: dontKnow,
                                 kind: .submit, other: other, text: text, thinking: thinking,
                                 thinkingWhileReading: reading, values: values))
    }
  }
  private static func reviewItem(_ wire: Components.Schemas.ReviewItem) -> ReviewBank.Item {
    .init(id: wire.id, sessionID: SessionID(wire.sessionId), questionID: wire.questionId,
          text: wire.text, dueAt: Date(timeIntervalSince1970: wire.dueAt / 1000),
          version: wire.version, isMistake: wire.isMistake, reviewCount: wire.reviewCount,
          suspensionReason: wire.suspension?.reason)
  }
  private static func reviewPending(_ wire: Components.Schemas.ReviewPending) throws -> ReviewBank
    .Pending {
    let question = try WireMapping.question(.init(value1: wire.question))
    guard question.id.value == wire.id else { throw ConnectionFailure.invalidResponse }
    return .init(id: wire.id, itemID: wire.itemId, version: wire.version, question: question)
  }
}
