import API
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Connection

struct CourseEvidenceConnectionTests {
  private static let session = "learning_" + String(repeating: "e", count: 32)

  private static let observed = """
  {
    "kind": "formative",
    "outcomes": [
      {
        "excluded": [
          {"answeredAt": 1794907980000, "answerRef": "answer:hinted", "questionId": "q-hinted",
           "reason": "hinted"}
        ],
        "outcome": 1,
        "reason": "shown",
        "score": 0.95,
        "status": "shown",
        "text": "Describe the two tidal bulges.",
        "window": [
          {"answeredAt": 1794907860000, "answerRef": "answer:own", "correct": true,
           "questionId": "q-own", "format": "own-words", "phase": "probe",
           "question": "What raises the two tidal bulges?",
           "questionDetails": "Name the force.",
           "response": ["The Moon's gravity."]},
          {"answeredAt": 1794907920000, "answerRef": "answer:choice", "correct": true,
           "questionId": "q-choice", "format": "choice", "phase": "teach",
           "question": "Where is the second bulge?",
           "response": ["On the opposite side"]}
        ]
      },
      {
        "excluded": [],
        "outcome": 2,
        "reason": "no-eligible-evidence",
        "score": null,
        "status": "not-shown",
        "text": "Name the force that raises them.",
        "window": []
      }
    ],
    "passMark": 0.9,
    "revision": 56,
    "session": "\(session)",
    "status": "observed",
    "unattributed": [
      {"answeredAt": 1794907860000, "answerRef": "answer:prediction",
       "questionId": "q-prediction", "reason": "prediction"}
    ]
  }
  """

  private static let legacy = """
  {
    "kind": "formative",
    "outcomes": [],
    "passMark": 0.9,
    "revision": 3,
    "session": "\(session)",
    "status": "unscored-legacy",
    "unattributed": []
  }
  """

  /// One excluded answer per high-level reason, in the schema's order.
  private static let exclusions: String = {
    let reasons = [
      "skipped", "dont-know-policy", "unsupported-response", "prediction",
      "not-an-outcome-check", "unbound-diagnostic", "superseded-brief",
      "unsourced-diagnostic", "judgment-missing", "below-standard", "hinted",
      "eligibility-uncertain", "partial-credit-policy", "grade-uncertain",
    ]
    let rows = reasons.enumerated().map { index, reason in
      #"{"answeredAt": 1794907980000, "answerRef": "answer:\#(index)","#
        + #" "questionId": "q-\#(index)", "reason": "\#(reason)"}"#
    }
    return """
    {
      "kind": "formative",
      "outcomes": [
        {
          "excluded": [\(rows.joined(separator: ","))],
          "outcome": 1,
          "reason": "unresolved-evidence",
          "score": null,
          "status": "unresolved",
          "text": "Describe the two tidal bulges.",
          "window": []
        }
      ],
      "passMark": 0.9,
      "revision": 4,
      "session": "\(session)",
      "status": "observed",
      "unattributed": []
    }
    """
  }()

  private func connection(_ transport: any ClientTransport) throws -> BackendConnection {
    let url = try #require(URL(string: "http://127.0.0.1:1234"))
    return BackendConnection(client: Client(serverURL: url, transport: transport,
                                            middlewares: [BearerAuth(token: "test-secret")]))
  }

  @Test func readMapsScoresWindowRowsAndUnattributedReasons() async throws {
    let transport = EvidenceTransport(status: .ok, response: Self.observed)
    let evidence = try await connection(transport)
      .courseEvidence(course: CourseID("tides-5f3a9c21"), lesson: "c1-l1")
    #expect(evidence.status == .observed)
    #expect(evidence.passMark == 0.9)
    #expect(evidence.outcomes.count == 2)
    let shown = try #require(evidence.outcomes.first)
    #expect(shown.id == 1)
    #expect(shown.text == "Describe the two tidal bulges.")
    #expect(shown.status == .shown)
    #expect(shown.reason == .shown)
    #expect(shown.score == 0.95)
    #expect(shown.window.map(\.answerRef) == ["answer:own", "answer:choice"])
    #expect(shown.window.first?.correct == true)
    #expect(shown.window.first?.format == .ownWords)
    #expect(shown.window.first?.phase == .probe)
    #expect(shown.window.first?.questionDetails == "Name the force.")
    #expect(shown.window.first?.response == ["The Moon's gravity."])
    #expect(shown.window.first?.answeredDate == Date(timeIntervalSince1970: 1794907860))
    #expect(shown.window.last?.questionDetails == nil)
    #expect(shown.window.last?.format == .choice)
    #expect(shown.window.last?.phase == .teach)
    #expect(shown.excluded.map(\.reason) == [.hinted])
    #expect(shown.excluded.first?.answeredDate == Date(timeIntervalSince1970: 1794907980))
    let empty = try #require(evidence.outcomes.last)
    #expect(empty.score == nil)
    #expect(empty.status == .notShown)
    #expect(empty.reason == .noEligibleEvidence)
    #expect(empty.window.isEmpty)
    #expect(evidence.unattributed.map(\.reason) == [.prediction])
    #expect(evidence.unattributed.first?.questionId == "q-prediction")
    #expect(await transport.path == "/v1/courses/tides-5f3a9c21/lessons/c1-l1/evidence")
    #expect(await transport.method == .get)
    #expect(await transport.bearer == "Bearer test-secret")
  }

  @Test func readKeepsAnEarlierUnscoredAttemptDistinct() async throws {
    let transport = EvidenceTransport(status: .ok, response: Self.legacy)
    let evidence = try await connection(transport)
      .courseEvidence(course: CourseID("tides-5f3a9c21"), lesson: "c1-l1")
    #expect(evidence.status == .unscoredLegacy)
    #expect(evidence.outcomes.isEmpty, "A legacy attempt is not filled with guessed outcomes")
    #expect(evidence.unattributed.isEmpty)
    #expect(evidence.passMark == 0.9)
  }

  @Test func readMapsEveryHighLevelExclusionReason() async throws {
    let transport = EvidenceTransport(status: .ok, response: Self.exclusions)
    let evidence = try await connection(transport)
      .courseEvidence(course: CourseID("tides-5f3a9c21"), lesson: "c1-l1")
    let outcome = try #require(evidence.outcomes.first)
    #expect(outcome.status == .unresolved)
    #expect(outcome.reason == .unresolvedEvidence)
    #expect(outcome.excluded.map(\.reason) == [
      .skipped, .dontKnowPolicy, .unsupportedResponse, .prediction, .notAnOutcomeCheck,
      .unboundDiagnostic, .supersededBrief, .unsourcedDiagnostic, .judgmentMissing,
      .belowStandard, .hinted, .eligibilityUncertain, .partialCreditPolicy, .gradeUncertain,
    ])
  }

  @Test func readRefusesAPayloadItCannotMap() async throws {
    let malformed = Self.observed.replacingOccurrences(
      of: #""format": "own-words""#, with: #""format": "spoken""#
    )
    let transport = EvidenceTransport(status: .ok, response: malformed)
    await #expect(throws: (any Error).self) {
      _ = try await connection(transport)
        .courseEvidence(course: CourseID("tides-5f3a9c21"), lesson: "c1-l1")
    }
  }

  @Test func anAbsentAttemptIsMissingRatherThanAnError() async throws {
    let transport = EvidenceTransport(
      status: .notFound,
      response: #"{"code":"missing","message":"The lesson attempt does not exist."}"#
    )
    do {
      _ = try await connection(transport)
        .courseEvidence(course: CourseID("tides-5f3a9c21"), lesson: "c1-l1")
      Issue.record("Expected an absent attempt")
    } catch ConnectionFailure.missing {
      // An attempt that does not exist yet is not a failed read.
    } catch {
      Issue.record("Expected a missing attempt, got \(error)")
    }
  }

  @Test func readRefusesAMalformedIdentifierBeforeSending() async throws {
    let transport = EvidenceTransport(status: .ok, response: Self.observed)
    await #expect(throws: ConnectionFailure.self) {
      _ = try await connection(transport)
        .courseEvidence(course: CourseID("not a course"), lesson: "c1-l1")
    }
    await #expect(throws: ConnectionFailure.self) {
      _ = try await connection(transport)
        .courseEvidence(course: CourseID("tides-5f3a9c21"), lesson: "../c1-l1")
    }
    #expect(await transport.path == nil)
  }
}

private actor EvidenceTransport: ClientTransport {
  let status: HTTPResponse.Status
  let response: String
  var path: String?
  var method: HTTPRequest.Method?
  var bearer: String?
  init(status: HTTPResponse.Status, response: String) {
    self.status = status
    self.response = response
  }

  func send(_ request: HTTPRequest, body: HTTPBody?, baseURL: URL,
            operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
    path = request.path
    method = request.method
    bearer = request.headerFields[.authorization]
    return (HTTPResponse(status: status, headerFields: [.contentType: "application/json"]),
            HTTPBody(response))
  }
}
