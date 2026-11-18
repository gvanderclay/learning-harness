import API
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Connection

struct CourseAttemptConnectionTests {
  private static let course = CourseID("tides-5f3a9c21")
  private static let lesson = "c1-l1"
  private static let session = SessionID("learning_" + String(repeating: "a", count: 32))
  private static let successor = SessionID("learning_" + String(repeating: "b", count: 32))

  private static let result = #"""
  {
    "attempt": 1,
    "finishedAt": 1795000000000,
    "kind": "result",
    "misunderstandings": [
      {"entryRef": "entry:3", "text": "The learner read the far-side bulge as a second pull."}
    ],
    "outcomes": [
      {
        "excluded": [],
        "outcome": 1,
        "reason": "shown",
        "score": 0.95,
        "status": "shown",
        "text": "Explain an invariant.",
        "window": [
          {
            "answeredAt": 1794907860000,
            "answerRef": "answer:own",
            "questionId": "q-own",
            "correct": true,
            "format": "own-words",
            "phase": "probe",
            "question": "State the invariant.",
            "questionDetails": "Use your own words.",
            "response": ["The value never changes."],
            "session": "\#(Self.session.value)"
          }
        ]
      },
      {
        "excluded": [
          {
            "answeredAt": 1794907980000,
            "answerRef": "answer:hinted",
            "questionId": "q-hinted",
            "reason": "hinted",
            "session": "\#(Self.session.value)"
          }
        ],
        "outcome": 2,
        "reason": "unresolved-evidence",
        "score": null,
        "status": "unresolved",
        "text": "Name the trade-off.",
        "window": []
      }
    ],
    "passMark": 0.9,
    "session": "\#(Self.session.value)",
    "state": "finished-with-gaps",
    "status": "observed",
    "taught": [
      {"entryRef": "entry:2", "text": "The invariant follows from the update rule."}
    ],
    "tutorSummary": {"entryRef": "entry:1", "text": "A saved diagnostic summary."},
    "unattributed": [
      {
        "answeredAt": 1794907860000,
        "answerRef": "answer:prediction",
        "questionId": "q-prediction",
        "reason": "prediction",
        "session": "\#(Self.session.value)"
      }
    ]
  }
  """#

  private static let detail = #"""
  {
    "action": "carry-on", "standing": "needs-review", "progressAvailable": true,
    "courseVersion": "\#(String(repeating: "a", count: 64))",
    "claimAvailable": false, "build": "\#(String(repeating: "a", count: 64))",
    "buildsOn": [],
    "failedCheck": null,
    "goal": {"origin": "builder", "text": "Explain invariance."},
    "goodPerformance": null,
    "id": "c1-l1",
    "lab": {"reason": "No safe measurement.", "type": "none"},
    "milestone": {"id": "m1", "name": "Explain change", "origin": "builder"},
    "moved": null,
    "number": "1.1",
    "outcomes": [{"origin": "builder", "text": "Explain an invariant."}],
    "part": {"id": "part-1", "name": "Foundations"},
    "references": [],
    "results": [
      {
        "attempt": 1,
        "finishedAt": 1795000000000,
        "session": "\#(Self.session.value)",
        "state": "finished-with-gaps"
      }
    ],
    "revision": 12,
    "session": "\#(Self.successor.value)",
    "state": "in-progress",
    "title": {"origin": "builder", "text": "Invariants"}
  }
  """#

  private static let oldDetail = #"""
  {
    "action": "carry-on", "standing": null, "progressAvailable": true,
    "courseVersion": "\#(String(repeating: "a", count: 64))",
    "claimAvailable": false, "build": "\#(String(repeating: "a", count: 64))",
    "buildsOn": [],
    "failedCheck": null,
    "goal": {"origin": "builder", "text": "Explain invariance."},
    "goodPerformance": null,
    "id": "c1-l1",
    "lab": {"reason": "No safe measurement.", "type": "none"},
    "milestone": {"id": "m1", "name": "Explain change", "origin": "builder"},
    "moved": null,
    "number": "1.1",
    "outcomes": [{"origin": "builder", "text": "Explain an invariant."}],
    "part": {"id": "part-1", "name": "Foundations"},
    "references": [],
    "state": "in-progress",
    "title": {"origin": "builder", "text": "Invariants"}
  }
  """#

  private func connection(_ transport: any ClientTransport) throws -> BackendConnection {
    let url = try #require(URL(string: "http://127.0.0.1:1234"))
    return BackendConnection(client: Client(serverURL: url, transport: transport,
                                            middlewares: [BearerAuth(token: "test-secret")]))
  }

  @Test func finishPostsTheConfirmedSessionAndRevisionAndMapsTheResult() async throws {
    let transport = AttemptTransport(status: .ok, response: Self.result)
    let result = try await connection(transport).finishCourseLesson(
      course: Self.course, lesson: Self.lesson, session: Self.session, expectedRevision: 12
    )
    #expect(result.session == Self.session)
    #expect(result.attempt == 1)
    #expect(result.finishedDate == Date(timeIntervalSince1970: 1_795_000_000))
    #expect(result.state == .finishedWithGaps)
    #expect(result.passMark == 0.9)
    #expect(result.status == .observed)
    #expect(result.outcomes.map(\.outcome) == [1, 2])
    #expect(result.outcomes.first?.score == 0.95)
    #expect(result.outcomes.first?.window.first?.session == Self.session)
    #expect(result.outcomes.first?.window.first?.format == .ownWords)
    #expect(result.outcomes.first?.window.first?.questionDetails == "Use your own words.")
    #expect(result.outcomes.last?.reason == .unresolvedEvidence)
    #expect(result.outcomes.last?.score == nil)
    #expect(result.gaps.map(\.outcome) == [2])
    #expect(result.unattributed.first?.session == Self.session)
    #expect(result.tutorSummary?.text == "A saved diagnostic summary.")
    #expect(result.tutorSummary?.entryRef == "entry:1")
    #expect(result.taught.map(\.entryRef) == ["entry:2"])
    #expect(result.misunderstandings.map(\.text)
      == ["The learner read the far-side bulge as a second pull."])
    #expect(await transport.path == "/v1/courses/tides-5f3a9c21/lessons/c1-l1/finish")
    #expect(await transport.method == .post)
    #expect(await transport.bearer == "Bearer test-secret")
    let body = try #require(await transport.body)
    let sent = try #require(
      try JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any]
    )
    #expect(sent["session"] as? String == Self.session.value)
    #expect(sent["expectedRevision"] as? Int == 12)
  }

  @Test func resultReadGetsTheSealedAttemptAndKeepsItsOwnSnapshot() async throws {
    let transport = AttemptTransport(status: .ok, response: Self.result)
    let result = try await connection(transport).courseAttemptResult(
      course: Self.course, lesson: Self.lesson, session: Self.session
    )
    #expect(result.session == Self.session)
    #expect(result.state == .finishedWithGaps)
    #expect(result.outcomes.last?.status == .unresolved)
    #expect(await transport.path
      == "/v1/courses/tides-5f3a9c21/lessons/c1-l1/attempts/\(Self.session.value)/result")
    #expect(await transport.method == .get)
  }

  @Test func retakePostsOnlyTheSealedPredecessorAndReturnsItsSuccessor() async throws {
    let transport = AttemptTransport(
      status: .ok, response: #"{"id":"\#(Self.successor.value)"}"#
    )
    let successor = try await connection(transport).retakeCourseLesson(
      course: Self.course, lesson: Self.lesson, session: Self.session
    )
    #expect(successor == Self.successor)
    #expect(await transport.path == "/v1/courses/tides-5f3a9c21/lessons/c1-l1/retake")
    #expect(await transport.method == .post)
    let body = try #require(await transport.body)
    let sent = try #require(
      try JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any]
    )
    #expect(sent["session"] as? String == Self.session.value)
    #expect(sent.count == 1, "Retake has no revision and no caller-supplied key")
  }

  @Test(arguments: [
    ("busy", CourseAttemptConflictCode.busy),
    ("stale-attempt", CourseAttemptConflictCode.staleAttempt),
    ("finished-attempt", CourseAttemptConflictCode.finishedAttempt),
    ("id-reused", CourseAttemptConflictCode.unknown),
  ])
  func finishKeepsTheBackendsStableConflictCodeAndMessage(
    code: String, expected: CourseAttemptConflictCode
  ) async throws {
    let transport = AttemptTransport(
      status: .conflict,
      response: #"{"code":"\#(code)","message":"The attempt changed."}"#
    )
    do {
      _ = try await connection(transport).finishCourseLesson(
        course: Self.course, lesson: Self.lesson, session: Self.session, expectedRevision: 12
      )
      Issue.record("Expected a conflict")
    } catch let conflict as CourseAttemptConflict {
      #expect(conflict.code == expected)
      #expect(conflict.message == "The attempt changed.")
    }
  }

  @Test func lessonDetailMapsTheLiveSessionRevisionAndSealedResults() async throws {
    let transport = AttemptTransport(status: .ok, response: Self.detail)
    let detail = try await connection(transport).courseLesson(
      course: Self.course, lesson: Self.lesson
    )
    #expect(detail.state == .inProgress)
    #expect(detail.session == Self.successor)
    #expect(detail.action == .carryOn && detail.standing == .needsReview)
    #expect(detail.activeSession == Self.successor && detail.currentResultSession == nil)
    #expect(detail.revision == 12)
    #expect(detail.results.map(\.session) == [Self.session])
    #expect(detail.results.first?.attempt == 1)
    #expect(detail.results.first?.state == .finishedWithGaps)
    #expect(detail.results.first?.finishedDate == Date(timeIntervalSince1970: 1_795_000_000))
  }

  @Test func aDetailWithoutOptionalAttemptFieldsLeavesThemAbsent() async throws {
    let transport = AttemptTransport(status: .ok, response: Self.oldDetail)
    let detail = try await connection(transport).courseLesson(
      course: Self.course, lesson: Self.lesson
    )
    #expect(detail.state == .inProgress)
    #expect(detail.session == nil)
    #expect(detail.revision == nil)
    #expect(detail.results.isEmpty)
  }

  @Test func malformedIdentifiersNeverLeaveTheClient() async throws {
    let transport = AttemptTransport(status: .ok, response: Self.result)
    let connection = try connection(transport)
    await #expect(throws: ConnectionFailure.self) {
      _ = try await connection.finishCourseLesson(
        course: CourseID("not a course"), lesson: Self.lesson, session: Self.session,
        expectedRevision: 12
      )
    }
    await #expect(throws: ConnectionFailure.self) {
      _ = try await connection.finishCourseLesson(
        course: Self.course, lesson: "../c1-l1", session: Self.session, expectedRevision: 12
      )
    }
    await #expect(throws: ConnectionFailure.self) {
      _ = try await connection.finishCourseLesson(
        course: Self.course, lesson: Self.lesson, session: SessionID("not-an-attempt"),
        expectedRevision: 12
      )
    }
    await #expect(throws: ConnectionFailure.self) {
      _ = try await connection.finishCourseLesson(
        course: Self.course, lesson: Self.lesson, session: Self.session, expectedRevision: 0
      )
    }
    await #expect(throws: ConnectionFailure.self) {
      _ = try await connection.courseAttemptResult(
        course: Self.course, lesson: Self.lesson, session: SessionID("not-an-attempt")
      )
    }
    #expect(await transport.path == nil)
  }

  @Test func aResultThatIsNotAResultIsRefused() async throws {
    let malformed = Self.result.replacingOccurrences(
      of: #""kind": "result""#, with: #""kind": "formative""#
    )
    let transport = AttemptTransport(status: .ok, response: malformed)
    await #expect(throws: (any Error).self) {
      _ = try await connection(transport).courseAttemptResult(
        course: Self.course, lesson: Self.lesson, session: Self.session
      )
    }
  }

  @Test func anUnsealedOrMissingResultIsMissing() async throws {
    let transport = AttemptTransport(
      status: .notFound,
      response: #"{"code":"missing","message":"The result does not exist."}"#
    )
    do {
      _ = try await connection(transport).courseAttemptResult(
        course: Self.course, lesson: Self.lesson, session: Self.session
      )
      Issue.record("Expected a missing result")
    } catch ConnectionFailure.missing {
      // Not sealed or not found is not a failed decoding.
    }
  }
}

private actor AttemptTransport: ClientTransport {
  let status: HTTPResponse.Status
  let response: String
  var path: String?
  var method: HTTPRequest.Method?
  var bearer: String?
  var body: String?

  init(status: HTTPResponse.Status, response: String) {
    self.status = status
    self.response = response
  }

  func send(_ request: HTTPRequest, body: HTTPBody?, baseURL: URL,
            operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
    path = request.path
    method = request.method
    bearer = request.headerFields[.authorization]
    if let body { self.body = try await String(collecting: body, upTo: 100_000) }
    return (HTTPResponse(status: status, headerFields: [.contentType: "application/json"]),
            HTTPBody(response))
  }
}
