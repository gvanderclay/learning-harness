import API
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Connection

/// A stateful faux course server at the HTTP boundary. The generated client, wire decoding and
/// domain mapping run unchanged through attempt -> finish -> result -> detail -> retake -> old
/// result, on an in-memory disposable course.
struct CourseAttemptFauxBackendTests {
  private static let course = CourseID("tides-5f3a9c21")
  private static let lesson = "c1-l1"
  private static let first = SessionID("learning_" + String(repeating: "a", count: 32))
  private static let second = SessionID("learning_" + String(repeating: "b", count: 32))

  private func connection(_ transport: any ClientTransport) throws -> BackendConnection {
    let url = try #require(URL(string: "http://127.0.0.1:1234"))
    return BackendConnection(client: Client(serverURL: url, transport: transport))
  }

  @Test func attemptFinishResultRetakeDecodesThroughEveryNativeStep() async throws {
    let server = FauxCourseServer()
    let backend = try connection(server)

    let attempt = try await backend.attemptCourseLesson(
      course: Self.course,
      lesson: Self.lesson,
      courseVersion: String(repeating: "a", count: 64)
    )
    #expect(attempt == .opened(Self.first))
    let live = try await backend.courseLesson(course: Self.course, lesson: Self.lesson)
    #expect(live.state == .inProgress)
    #expect(live.session == Self.first)
    #expect(live.revision == 1)
    #expect(live.results.isEmpty)

    let result = try await backend.finishCourseLesson(
      course: Self.course, lesson: Self.lesson, session: Self.first, expectedRevision: 1
    )
    #expect(result.session == Self.first)
    #expect(result.state == .finishedWithGaps)
    #expect(result.outcomes.map(\.status) == [.shown, .unresolved])
    #expect(result.gaps.map(\.outcome) == [2])
    #expect(result.tutorSummary?.text == "A saved opening assessment.")

    let replay = try await backend.finishCourseLesson(
      course: Self.course, lesson: Self.lesson, session: Self.first, expectedRevision: 1
    )
    #expect(replay == result, "The exact session and revision replay the same result")
    #expect(await server.finishCalls == 1, "The replays never write a second result")

    let read = try await backend.courseAttemptResult(
      course: Self.course, lesson: Self.lesson, session: Self.first
    )
    #expect(read == result)

    let sealed = try await backend.courseLesson(course: Self.course, lesson: Self.lesson)
    #expect(sealed.state == .finishedWithGaps)
    #expect(sealed.session == Self.first)
    #expect(sealed.revision == nil)
    #expect(sealed.results.map(\.session) == [Self.first])
    #expect(sealed.results.first?.state == .finishedWithGaps)

    let successor = try await backend.retakeCourseLesson(
      course: Self.course, lesson: Self.lesson, session: Self.first
    )
    #expect(successor == Self.second)
    #expect(try await backend.retakeCourseLesson(
      course: Self.course, lesson: Self.lesson, session: Self.first
    ) == Self.second, "The sealed predecessor always replays its one successor")
    #expect(await server.retakeCalls == 1,
            "The duplicate replay never starts a second successor")

    let retaken = try await backend.courseLesson(course: Self.course, lesson: Self.lesson)
    #expect(retaken.state == .inProgress)
    #expect(retaken.session == Self.second)
    #expect(retaken.revision == 1)
    #expect(retaken.results.map(\.session) == [Self.first])

    let old = try await backend.courseAttemptResult(
      course: Self.course, lesson: Self.lesson, session: Self.first
    )
    #expect(old == result, "The old result stays readable after a retake")
  }
}

private actor FauxCourseServer: ClientTransport {
  let course = "tides-5f3a9c21"
  let lesson = "c1-l1"
  let first = SessionID("learning_" + String(repeating: "a", count: 32))
  let second = SessionID("learning_" + String(repeating: "b", count: 32))
  private var firstSealed = false
  private var secondLive = false
  private(set) var finishCalls = 0
  private(set) var retakeCalls = 0

  func send(_ request: HTTPRequest, body: HTTPBody?, baseURL: URL,
            operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
    let incoming: String
    if let body { incoming = try await String(collecting: body, upTo: 100_000) }
    else { incoming = "" }
    switch (request.method, request.path) {
    case (.post, "/v1/courses/\(course)/lessons/\(lesson)/attempt"):
      return ok(#"{"id":"\#(first.value)"}"#)
    case (.get, "/v1/courses/\(course)/lessons/\(lesson)"):
      return ok(detail())
    case (.post, "/v1/courses/\(course)/lessons/\(lesson)/finish"):
      return finish(incoming)
    case (.post, "/v1/courses/\(course)/lessons/\(lesson)/retake"):
      return retake(incoming)
    case (.get, "/v1/courses/\(course)/lessons/\(lesson)/attempts/\(first.value)/result"):
      guard firstSealed else { return missing() }
      return ok(result())
    case (.get, "/v1/courses/\(course)/lessons/\(lesson)/attempts/\(second.value)/result"):
      return missing()
    default:
      return missing()
    }
  }

  private func finish(_ body: String) -> (HTTPResponse, HTTPBody?) {
    guard let sent = try? JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any],
          sent["session"] as? String == first.value,
          let revision = sent["expectedRevision"] as? Int,
          revision == 1 else {
      return conflict("stale-attempt", "The attempt changed.")
    }
    if firstSealed { return ok(result()) }
    firstSealed = true
    finishCalls += 1
    return ok(result())
  }

  private func retake(_ body: String) -> (HTTPResponse, HTTPBody?) {
    guard let sent = try? JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any],
          sent["session"] as? String == first.value,
          firstSealed else {
      return conflict("finished-attempt", "Finish the attempt first.")
    }
    if secondLive { return ok(#"{"id":"\#(second.value)"}"#) }
    retakeCalls += 1
    secondLive = true
    return ok(#"{"id":"\#(second.value)"}"#)
  }

  private func detail() -> String {
    let session = secondLive ? second.value : first.value
    let state = secondLive ? "in-progress" : (firstSealed ? "finished-with-gaps" : "in-progress")
    let revision = secondLive ? #","revision": 1"# : (firstSealed ? "" : #","revision": 1"#)
    let results = firstSealed
      ? #","results":[{"attempt":1,"finishedAt":1795000000000,"session":"\#(first.value)","state":"finished-with-gaps"}]"#
      : ""
    let action = firstSealed && !secondLive ? "take-again" : "carry-on"
    let standing = firstSealed ? #""finished-with-gaps""# : "null"
    return #"""
    {
      "action": "\#(action)", "standing": \#(standing), "progressAvailable": true,
      "courseVersion": "\#(String(repeating: "a", count: 64))",
      "claimAvailable": false, "build": "\#(String(repeating: "a", count: 64))",
      "buildsOn": [], "failedCheck": null,
      "goal": {"origin": "builder", "text": "Explain invariance."},
      "goodPerformance": null, "id": "\#(lesson)",
      "lab": {"reason": "No safe measurement.", "type": "none"},
      "milestone": {"id": "m1", "name": "Explain change", "origin": "builder"},
      "moved": null, "number": "1.1",
      "outcomes": [{"origin": "builder", "text": "Explain an invariant."},
                   {"origin": "builder", "text": "Name the trade-off."}],
      "part": {"id": "part-1", "name": "Foundations"}, "references": [],
      "session": "\#(session)", "state": "\#(state)"\#(revision)\#(results),
      "title": {"origin": "builder", "text": "Invariants"}
    }
    """#
  }

  private func result() -> String {
    #"""
    {
      "attempt": 1, "finishedAt": 1795000000000, "kind": "result",
      "misunderstandings": [], "outcomes": [
        {"excluded": [], "outcome": 1, "reason": "shown", "score": 0.95, "status": "shown",
         "text": "Explain an invariant.", "window": []},
        {"excluded": [], "outcome": 2, "reason": "unresolved-evidence", "score": null,
         "status": "unresolved", "text": "Name the trade-off.", "window": []}
      ],
      "passMark": 0.9, "session": "\#(first.value)", "state": "finished-with-gaps",
      "status": "observed", "taught": [],
      "tutorSummary": {"entryRef": "entry:1", "text": "A saved opening assessment."},
      "unattributed": []
    }
    """#
  }

  private func ok(_ json: String) -> (HTTPResponse, HTTPBody?) {
    (HTTPResponse(status: .ok, headerFields: [.contentType: "application/json"]), HTTPBody(json))
  }

  private func missing() -> (HTTPResponse, HTTPBody?) {
    (HTTPResponse(status: .notFound, headerFields: [.contentType: "application/json"]),
     HTTPBody(#"{"code":"missing","message":"Not found."}"#))
  }

  private func conflict(_ code: String, _ message: String) -> (HTTPResponse, HTTPBody?) {
    (HTTPResponse(status: .conflict, headerFields: [.contentType: "application/json"]),
     HTTPBody(#"{"code":"\#(code)","message":"\#(message)"}"#))
  }
}
