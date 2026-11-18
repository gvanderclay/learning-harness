import API

extension BackendConnection {
  /// The preflight reads the exact publication and progress the learner is about to
  /// confirm. Its token is single-use and is never sent just for opening the alert.
  public func prepareCourseRemoval(
    course: CourseID, action: CourseRemovalAction, courseVersion: String
  ) async throws -> String {
    guard course.isValid, Self.validCourseVersion(courseVersion) else {
      throw CourseRemovalRefusal.invalid
    }
    switch try await client.prepareCourseRemoval(.init(
      path: .init(course: course.value),
      body: .json(.init(action: action.wire, courseVersion: courseVersion))
    )) {
    case .ok(let response):
      let proof = try response.body.json.confirmation
      guard Self.validCourseRemovalProof(proof) else { throw ConnectionFailure.invalidResponse }
      return proof
    case .notFound: throw CourseRemovalRefusal.missing
    case .unauthorized: throw CourseRemovalRefusal.unauthorized
    case .badRequest, .unprocessableContent: throw CourseRemovalRefusal.invalid
    case .conflict(let response): throw try Self.removalRefusal(response.body.json)
    case .internalServerError, .serviceUnavailable, .undocumented:
      throw ConnectionFailure.invalidResponse
    }
  }

  /// One destructive POST. Unknown, malformed and server-failure replies are not
  /// refusals: the client must reconcile by reading, never resubmit the proof.
  public func removeCourse(
    course: CourseID, action: CourseRemovalAction, confirmation: String
  ) async throws -> CourseRemovalReceipt {
    guard course.isValid, Self.validCourseRemovalProof(confirmation) else {
      throw CourseRemovalRefusal.invalid
    }
    switch try await client.removeCourse(.init(
      path: .init(course: course.value),
      body: .json(.init(action: action.wire, confirmation: confirmation))
    )) {
    case .ok(let response):
      let reply = try response.body.json
      switch (action, reply.value1, reply.value2) {
      case (.reset, let reset?, nil) where Self.validCourseVersion(reset.courseVersion):
        return .reset(courseVersion: reset.courseVersion)
      case (.delete, nil, .some): return .deleted
      default: throw ConnectionFailure.invalidResponse
      }
    case .notFound: throw CourseRemovalRefusal.missing
    case .unauthorized: throw CourseRemovalRefusal.unauthorized
    case .badRequest, .unprocessableContent: throw CourseRemovalRefusal.invalid
    case .conflict(let response): throw try Self.removalRefusal(response.body.json)
    case .internalServerError, .serviceUnavailable, .undocumented:
      throw ConnectionFailure.invalidResponse
    }
  }

  static func validCourseVersion(_ value: String) -> Bool {
    value.wholeMatch(of: /[0-9a-f]{64}/) != nil
  }

  private static func validCourseRemovalProof(_ value: String) -> Bool {
    value.wholeMatch(of: /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/) != nil
  }

  private static func removalRefusal(_ error: Components.Schemas.Problem) throws
    -> CourseRemovalRefusal
  {
    if error.code.value6 == .stale_hyphen_course { return .staleCourse }
    if error.code.value7 == .stale_hyphen_confirmation { return .staleConfirmation }
    if error.code.value8 == .course_hyphen_busy { return .busy }
    if error.code.value9 == .course_hyphen_layout { return .unsupportedLayout }
    if error.code.value10 == .course_hyphen_referenced { return .referenced }
    throw ConnectionFailure.invalidResponse
  }
}

private extension CourseRemovalAction {
  var wire: Components.Schemas.CourseRemovalAction {
    switch self {
    case .reset: .init(value1: .reset)
    case .delete: .init(value2: .delete)
    }
  }
}
