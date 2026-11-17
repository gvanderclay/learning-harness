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
    "lessons":[
      {"failedCheck":false,"hasLab":true,"id":"c1-l1","milestone":"m1","number":"1.1","part":"part-1","state":"not-started","title":"The Moon and the ocean"},
      {"failedCheck":true,"hasLab":false,"id":"c2-l1","milestone":"m2","number":"2.1","part":"part-2","state":"in-progress","title":"The tidal day"}
    ],
    "milestones":[
      {"id":"m1","lessons":["c1-l1"],"name":"Explain the causes","sentences":["Explain how the Moon raises two bulges."]}
    ],
    "parts":[{"id":"part-1","name":"The Moon"},{"id":"part-2","name":"Reading tides"}],
    "recommended":"c1-l1",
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

  private static let lesson = #"""
  {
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
    #expect(page.recommended == "c1-l1")
    #expect(page.lessons.count == 2)
    #expect(page.lessons[0].number == "1.1")
    #expect(page.lessons[0].title == "The Moon and the ocean")
    #expect(page.lessons[0].part == "part-1")
    #expect(page.lessons[0].milestone == "m1")
    #expect(page.lessons[0].hasLab)
    #expect(!page.lessons[0].failedCheck)
    #expect(page.lessons[0].state == .notStarted)
    #expect(page.lessons[1].failedCheck)
    #expect(page.lessons[1].state == .inProgress)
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
  init(status: HTTPResponse.Status, response: String) {
    self.status = status
    self.response = response
  }

  func send(_ request: HTTPRequest, body: HTTPBody?, baseURL: URL,
            operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
    path = request.path
    method = request.method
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
