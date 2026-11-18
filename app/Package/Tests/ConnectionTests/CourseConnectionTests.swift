import API
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Connection

struct CourseConnectionTests {
  private static let list = #"""
  {"courses":[{"goal":"Understand tides","id":"tides-5f3a9c21","inProgress":0,"lessons":8}],"unavailable":1}
  """#

  private static let page = #"""
  {
    "builtAt":"2026-11-17T09:30:00.000Z",
    "goal":"Understand tides",
    "id":"tides-5f3a9c21",
    "progressAvailable":true,
    "claimsAvailable":true,
    "lessons":[
      {"action":"take-again","standing":"done","failedCheck":false,"hasLab":true,"id":"c1-l1","milestone":"m1","number":"1.1","part":"part-1","state":"done","title":"The Moon and the ocean"},
      {"action":"carry-on","standing":"done","failedCheck":true,"hasLab":false,"id":"c2-l1","milestone":"m2","number":"2.1","part":"part-2","state":"in-progress","title":"The tidal day"},
      {"action":"start","standing":null,"failedCheck":false,"hasLab":false,"id":"c2-l2","milestone":"m2","number":"2.2","part":"part-2","state":"claimed","title":"Reading a tide table"},
      {"action":"take-again","standing":"needs-review","failedCheck":false,"hasLab":true,"id":"c2-l3","milestone":"m2","number":"2.3","part":"part-2","state":"needs-review","title":"Predicting high water"}
    ],
    "milestones":[
      {"id":"m1","lessons":["c1-l1"],"name":"Explain the causes","sentences":["Explain how the Moon raises two bulges."],"reached":true,
       "counts":{"total":1,"done":1,"finishedWithGaps":0,"needsReview":0,"claimed":0,"inProgress":0}},
      {"id":"m2","lessons":["c2-l2","c2-l3","c2-l1"],"name":"Predict tides","sentences":[],"reached":false,
       "counts":{"total":3,"done":1,"finishedWithGaps":0,"needsReview":1,"claimed":1,"inProgress":1}}
    ],
    "needsLook":["c2-l3"],
    "parts":[{"id":"part-1","name":"The Moon"},{"id":"part-2","name":"Reading tides"}],
    "recommended":"c2-l1",
    "report":{
      "checks":[
        {"check":"lab","lesson":"c1-l1","reason":"The lab shows both outcomes."},
        {"check":"outcomes","lesson":null,"reason":"Every outcome is taught."}
      ],
      "dollars":1.25,
      "dollarsPartial":true,
      "failed":[{"lesson":"c2-l1","reason":"The lab shows only one outcome."}],
      "gaps":["The notes mention amphidromic points."],
      "leftOut":[{"reason":"Not about tides.","units":["u-moon","u-solar"]}],
      "moved":[{"after":"c1-l1","lesson":"c2-l1","reason":"Needs the table first."}],
      "notBuilt":[{"chapter":4,"reason":"The learner ended the build.","title":"Tides in the solar system"}],
      "sources":1
    }
  }
  """#

  private static let build = String(repeating: "a", count: 64)

  private static let lesson = #"""
  {
    "action":"start","standing":null,"progressAvailable":true,"claimAvailable":true,"build":"\#(Self.build)",
    "buildsOn":[{"lesson":"c1-l1","number":"1.1","title":"The Moon and the ocean"}],
    "failedCheck":"The lab shows only one of the two outcomes it names.",
    "goal":{"origin":"builder","text":"Read a tide table."},
    "goodPerformance":{"sentence":"Read a tide table and predict the next high water.","text":"You can read the next high water."},
    "id":"c2-l2",
    "lab":{"build":"Build a table.","continues":{"lesson":"c1-l1","number":"1.1","title":"The Moon and the ocean"},"from":"The notes' exercise.","measure":"Measure the height.","origin":"source","shows":[1,2],"type":"lab"},
    "milestone":{"id":"m2","name":"Predict tides","origin":"builder"},
    "moved":{"after":"c2-l1","reason":"Needs the table first."},
    "number":"2.2",
    "outcomes":[{"origin":"builder","text":"Read a table."},{"origin":"source","text":"Predict high water."}],
    "part":{"id":"part-2","name":"Reading tides"},
    "references":["notes/foundations.md lines 1-40"],
    "state":"not-started",
    "title":{"origin":"source","text":"Reading a tide table"}
  }
  """#

  private static let noLab = #"""
  {
    "action":"carry-on","standing":null,"progressAvailable":true,"claimAvailable":false,"build":"\#(Self.build)",
    "buildsOn":[],
    "failedCheck":null,
    "goal":{"origin":"builder","text":"Report what you saw."},
    "goodPerformance":null,
    "id":"c3-l3",
    "lab":{"reason":"No safe measurement.","type":"none"},
    "milestone":{"id":"m2","name":"Predict tides","origin":"source"},
    "moved":null,
    "number":"3.3",
    "outcomes":[{"origin":"builder","text":"Report your observations."}],
    "part":{"id":"part-3","name":"Field work"},
    "references":[],
    "state":"in-progress",
    "title":{"origin":"builder","text":"Reporting your observations"}
  }
  """#

  private func connection(_ transport: any ClientTransport) throws -> BackendConnection {
    let url = try #require(URL(string: "http://127.0.0.1:1234"))
    return BackendConnection(client: Client(serverURL: url, transport: transport,
                                            middlewares: [BearerAuth(token: "test-secret")]))
  }

  @Test func listMapsEverySummaryAndTheUnavailableCount() async throws {
    let transport = CourseTransport(response: Self.list)
    let list = try await connection(transport).courseList()
    #expect(list.courses.count == 1)
    #expect(list.courses.first?.id.value == "tides-5f3a9c21")
    #expect(list.courses.first?.goal == "Understand tides")
    #expect(list.courses.first?.lessons == 8)
    #expect(list.courses.first?.inProgress == 0)
    #expect(list.unavailable == 1)
    #expect(await transport.path == "/v1/courses")
    #expect(await transport.bearer == "Bearer test-secret")
  }

  @Test func pageMapsTheNextLessonMilestonesAndEveryReportBlock() async throws {
    let transport = CourseTransport(response: Self.page)
    let page = try await connection(transport).coursePage(CourseID("tides-5f3a9c21"))
    #expect(page.id.value == "tides-5f3a9c21")
    #expect(page.goal == "Understand tides")
    #expect(page.builtAt == "2026-11-17T09:30:00.000Z")
    #expect(page.recommended == "c2-l1")
    #expect(page.needsLook == ["c2-l3"])
    #expect(page.progressAvailable && page.claimsAvailable)
    #expect(page.lessons.count == 4)
    #expect(page.lessons[0].number == "1.1")
    #expect(page.lessons[0].title == "The Moon and the ocean")
    #expect(page.lessons[0].part == "part-1")
    #expect(page.lessons[0].milestone == "m1")
    #expect(page.lessons[0].hasLab)
    #expect(!page.lessons[0].failedCheck)
    #expect(page.lessons.map(\.state) == [.done, .inProgress, .claimed, .needsReview])
    #expect(page.lessons.map(\.action) == [.takeAgain, .carryOn, .start, .takeAgain])
    #expect(page.lessons.map(\.standing) == [.done, .done, nil, .needsReview])
    #expect(page.lessons[1].failedCheck)
    #expect(page.milestones.first?.reached == true)
    #expect(page.milestones.last?.reached == false)
    #expect(page.milestones.last?.lessons == ["c2-l2", "c2-l3", "c2-l1"])
    #expect(page.milestones.last?.counts == .init(
      total: 3, done: 1, needsReview: 1, claimed: 1, inProgress: 1
    ))
    #expect(page.milestones.first?.name == "Explain the causes")
    #expect(page.milestones.first?.sentences == ["Explain how the Moon raises two bulges."])
    #expect(page.milestones.first?.lessons == ["c1-l1"])
    #expect(page.parts.map(\.name) == ["The Moon", "Reading tides"])
    #expect(page.report.checks.count == 2)
    #expect(page.report.checks[1].lesson == nil)
    #expect(page.report.dollars == 1.25)
    #expect(page.report.dollarsPartial)
    #expect(page.report.failed.first?.lesson == "c2-l1")
    #expect(page.report.failed.first?.reason == "The lab shows only one outcome.")
    #expect(page.report.gaps == ["The notes mention amphidromic points."])
    #expect(page.report.leftOut.first?.units == ["u-moon", "u-solar"])
    #expect(page.report.moved.first?.after == "c1-l1")
    #expect(page.report.notBuilt.first?.chapter == 4)
    #expect(page.report.notBuilt.first?.title == "Tides in the solar system")
    #expect(page.report.sources == 1)
    #expect(await transport.path == "/v1/courses/tides-5f3a9c21")
  }

  @Test func lessonMapsAttributionTheLabAndItsLinks() async throws {
    let transport = CourseTransport(response: Self.lesson)
    let lesson = try await connection(transport)
      .courseLesson(course: CourseID("tides-5f3a9c21"), lesson: "c2-l2")
    #expect(lesson.id == "c2-l2")
    #expect(lesson.number == "2.2")
    #expect(lesson.title == CourseAttributed(text: "Reading a tide table", origin: .source))
    #expect(lesson.goal == CourseAttributed(text: "Read a tide table.", origin: .builder))
    #expect(lesson.milestone.name == "Predict tides")
    #expect(lesson.milestone.origin == .builder)
    #expect(lesson.part.name == "Reading tides")
    #expect(lesson.outcomes.map(\.origin) == [.builder, .source])
    #expect(lesson.goodPerformance?
      .sentence == "Read a tide table and predict the next high water.")
    #expect(lesson.goodPerformance?.text == "You can read the next high water.")
    #expect(lesson.failedCheck == "The lab shows only one of the two outcomes it names.")
    #expect(lesson.moved?.after == "c2-l1")
    #expect(lesson.moved?.reason == "Needs the table first.")
    #expect(lesson.references == ["notes/foundations.md lines 1-40"])
    #expect(lesson.state == .notStarted)
    #expect(lesson.action == .start && lesson.standing == nil)
    #expect(lesson.build == Self.build)
    #expect(lesson.progressAvailable && lesson.claimAvailable)
    #expect(lesson.buildsOn.first?.number == "1.1")
    guard case .lab(let lab) = lesson.lab else {
      Issue.record("Expected a lab description")
      return
    }
    #expect(lab.build == "Build a table.")
    #expect(lab.measure == "Measure the height.")
    #expect(lab.shows == [1, 2])
    #expect(lab.from == "The notes' exercise.")
    #expect(lab.origin == .source)
    #expect(lab.continues?.lesson == "c1-l1")
    #expect(await transport.path == "/v1/courses/tides-5f3a9c21/lessons/c2-l2")
  }

  @Test func noLabAndMissingOptionalBlocksMapWithoutInventingValues() async throws {
    let transport = CourseTransport(response: Self.noLab)
    let lesson = try await connection(transport)
      .courseLesson(course: CourseID("tides-5f3a9c21"), lesson: "c3-l3")
    #expect(lesson.goodPerformance == nil)
    #expect(lesson.failedCheck == nil)
    #expect(lesson.moved == nil)
    #expect(lesson.buildsOn.isEmpty)
    #expect(lesson.references.isEmpty)
    #expect(lesson.state == .inProgress)
    guard case .none(let reason) = lesson.lab else {
      Issue.record("Expected no lab")
      return
    }
    #expect(reason == "No safe measurement.")
  }

  @Test(arguments: [true, false])
  func claimSendsOnlyTheDesiredValueAndObservedBuild(claimed: Bool) async throws {
    let response = claimed
      ? Self.lesson.replacingOccurrences(
        of: "\"state\":\"not-started\"",
        with: "\"state\":\"claimed\""
      )
      : Self.lesson
    let transport = CourseStatusTransport(status: .ok, response: response)
    let detail = try await connection(transport).setCourseLessonClaim(
      course: .init("tides-5f3a9c21"), lesson: "c2-l2", build: Self.build, claimed: claimed
    )
    #expect(detail.state == (claimed ? .claimed : .notStarted))
    #expect(detail.action == .start && detail.standing == nil)
    #expect(detail.currentResultSession == nil && detail.activeSession == nil)
    #expect(detail.claimAvailable)
    #expect(await transport.path == "/v1/courses/tides-5f3a9c21/lessons/c2-l2/claim")
    #expect(await transport.method == .post)
    #expect(await transport.bearer == "Bearer test-secret")
    let body = try #require(await transport.body)
    let sent = try #require(try JSONSerialization
      .jsonObject(with: Data(body.utf8)) as? [String: Any])
    #expect(sent["build"] as? String == Self.build)
    #expect(sent["claimed"] as? Bool == claimed)
    #expect(sent.count == 2)
  }

  @Test(arguments: ["stale-build", "claim-not-available"])
  func aClaimConflictKeepsTheBackendsMessage(code: String) async throws {
    let transport = CourseStatusTransport(
      status: .conflict, response: #"{"code":"\#(code)","message":"Read the lesson again."}"#
    )
    do {
      _ = try await connection(transport).setCourseLessonClaim(
        course: .init("tides-5f3a9c21"), lesson: "c2-l2", build: Self.build, claimed: true
      )
      Issue.record("Expected a claim conflict")
    } catch ConnectionFailure.conflict(let message) {
      #expect(message == "Read the lesson again.")
    }
  }

  private static let lessonSession = SessionID("learning_" + String(repeating: "c", count: 32))

  @Test func attemptOpensTheReturnedSessionThroughOnePost() async throws {
    let transport = CourseStatusTransport(
      status: .ok, response: "{\"id\":\"\(Self.lessonSession.value)\"}"
    )
    let attempt = try await connection(transport)
      .attemptCourseLesson(course: CourseID("tides-5f3a9c21"), lesson: "c1-l1")
    #expect(attempt == .opened(Self.lessonSession))
    #expect(await transport.path == "/v1/courses/tides-5f3a9c21/lessons/c1-l1/attempt")
    #expect(await transport.method == .post)
  }

  @Test func attemptKeepsTheBackendsConflictAndRefusalMessages() async throws {
    let conflict = CourseStatusTransport(
      status: .conflict,
      response: #"{"code":"busy","message":"This creation id already names a different session."}"#
    )
    do {
      _ = try await connection(conflict)
        .attemptCourseLesson(course: CourseID("tides-5f3a9c21"), lesson: "c1-l1")
      Issue.record("Expected a conflict")
    } catch ConnectionFailure.conflict(let message) {
      #expect(message == "This creation id already names a different session.")
    }

    let refused = CourseStatusTransport(
      status: .unprocessableContent,
      response: #"{"code":"invalid","message":"The lesson exceeds the brief bounds."}"#
    )
    #expect(try await connection(refused)
      .attemptCourseLesson(course: CourseID("tides-5f3a9c21"), lesson: "c1-l1")
      == .refused("The lesson exceeds the brief bounds."))
  }

  @Test func attemptRefusesAMalformedLessonIdentifierBeforeSending() async throws {
    let transport = CourseStatusTransport(status: .ok, response: #"{"id":"x"}"#)
    await #expect(throws: ConnectionFailure.self) {
      _ = try await connection(transport)
        .attemptCourseLesson(course: CourseID("tides-5f3a9c21"), lesson: "../etc")
    }
    #expect(await transport.path == nil)
  }
}

private actor CourseStatusTransport: ClientTransport {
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

private actor CourseTransport: ClientTransport {
  let response: String
  var path: String?
  var bearer: String?
  init(response: String) { self.response = response }

  func send(_ request: HTTPRequest, body: HTTPBody?, baseURL: URL,
            operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
    path = request.path
    bearer = request.headerFields[.authorization]
    return (HTTPResponse(status: .ok, headerFields: [.contentType: "application/json"]),
            HTTPBody(response))
  }
}
