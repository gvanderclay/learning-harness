import API
import Foundation
import Testing

@testable import Connection

struct TeachingWireMappingTests {
  @Test(arguments: [false, true])
  func learnerAssessmentMapsInHistory(withoutLearnerList: Bool) throws {
    let field = withoutLearnerList ? "" : #", "forLearner":"- You can trace reads.""#
    let assessment = #"{"strands":[{"strand":"s","assessment":"Floor: s. Ceiling: t (70%)."}],"summary":"Build from s."\#(field)}"#
    let expected = Assessment(
      strands: [.init(name: "s", assessment: "Floor: s. Ceiling: t (70%).")],
      summary: "Build from s.", forLearner: withoutLearnerList ? nil : "- You can trace reads.")
    #expect(try item(#"{"kind":"handoff","id":"h","assessment":\#(assessment)}"#)
      == .handoff(id: "h", assessment: expected))
  }

  private let id = "learning_" + String(repeating: "d", count: 32)

  private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
    try JSONDecoder().decode(type, from: Data(json.utf8))
  }

  private func item(_ json: String) throws -> ConversationItem {
    try WireMapping.item(decode(Components.Schemas.HistoryItem.self, json))
  }

  @Test func planHistoryItemKeepsEveryVersionNodeAndEdge() throws {
    let wire = #"""
    {"kind":"plan","id":"p2","version":2,"mermaid":"graph TD\n  a --> b",
     "nodes":[{"id":"a","title":"First"},{"id":"b","title":"Second"}],
     "edges":[{"from":"a","to":"b"}]}
    """#
    #expect(try item(wire) == .plan(id: "p2", map: LearningMap(
      version: 2, nodes: [.init(id: "a", title: "First"), .init(id: "b", title: "Second")],
      edges: [.init(from: "a", to: "b")])))
  }

  @Test(arguments: [("predict", TeachingTag.Kind.predict), ("check", TeachingTag.Kind.check)])
  func tagsMapOnGradedAndRecallQuestionsAndStayOffOthers(
    wireType: String, kind: TeachingTag.Kind
  ) throws {
    let tag = #""tag":{"nodeId":"load","type":"\#(wireType)"}"#
    let probe = try item(#"""
    {"kind":"question","id":"q","question":{"kind":"probe","id":"q","text":"Q","multiSelect":false,"options":[{"label":"A","value":"a"}],\#(tag)}}
    """#)
    let recall = try item(#"""
    {"kind":"question","id":"r","question":{"kind":"recall","id":"r","text":"Q",\#(tag)}}
    """#)
    let ask = try item(#"""
    {"kind":"question","id":"a","question":{"kind":"ask","id":"a","text":"Q","multiSelect":false,"options":[]}}
    """#)
    let expected = TeachingTag(nodeID: "load", kind: kind)
    guard case .question(_, _, nil, nil, let probeTag) = probe,
          case .question(_, _, nil, nil, let recallTag) = recall,
          case .question(_, _, nil, nil, let askTag) = ask
    else {
      Issue.record("Expected unanswered questions")
      return
    }
    #expect(probeTag == expected)
    #expect(recallTag == expected)
    #expect(askTag == nil, "ask_user_question carries no teaching tag and arrives open")
  }

  @Test func liveQuestionEventCarriesItsTag() throws {
    let event = #"""
    {"type":"question","question":{"kind":"recall","id":"q","text":"Q","tag":{"nodeId":"n","type":"check"}}}
    """#
    let update = try WireMapping.update(decode(Components.Schemas.StreamEvent.self, event))
    guard case .question(_, let tag) = update else {
      Issue.record("Expected question update")
      return
    }
    #expect(tag == TeachingTag(nodeID: "n", kind: .check))
  }

  @Test func unknownTagRoleIsRefusedByTheGeneratedDecoder() {
    let wire = #"""
    {"kind":"question","id":"q","question":{"kind":"recall","id":"q","text":"Q","tag":{"nodeId":"n","type":"mastered"}}}
    """#
    #expect(throws: (any Error).self) {
      _ = try item(wire)
    }
  }

  @Test func readingThoughtsMapAsTheirOwnChannel() throws {
    let wire = #"""
    {"kind":"question","id":"r","question":{"kind":"recall","id":"r","text":"Q","tag":{"nodeId":"n","type":"check"}},"answer":{"kind":"recall","answeredAt":0,"text":"answer","thinking":"after","thinkingWhileReading":"before"},"reveal":{"kind":"recall","committedAnswer":"key"}}
    """#
    guard case .question(_, _, let answer, _, _) = try item(wire) else {
      Issue.record("Expected question")
      return
    }
    #expect(answer == .recall(text: "answer", thinking: "after", readingThinking: "before"))
  }

  @Test func legacyAssessmentOnlySnapshotIsRejected() {
    let wire = #"""
    {"id":"\#(id)","revision":4,"history":[],"phase":"plan","continuation":"assessment-only","recovery":{"kind":"none"}}
    """#
    #expect(throws: (any Error).self) {
      try WireMapping.snapshot(decode(Components.Schemas.Snapshot.self, wire))
    }
  }

  @Test func snapshotMapsTeacherModeThreePhasesAndTeacherPending() throws {
    for (wirePhase, phase) in [("probe", SessionSnapshot.Phase.probe), ("plan", .plan),
                               ("teach", .teach)] {
      let wire = #"""
      {"id":"\#(id)","revision":4,"history":[],"phase":"\#(wirePhase)","continuation":"teacher","recovery":{"kind":"teacher-pending","conclusionId":"h"}}
      """#
      let snapshot = try WireMapping.snapshot(
        decode(Components.Schemas.Snapshot.self, wire))
      #expect(snapshot.phase == phase)
      #expect(snapshot.recovery == .teacherPending)
      #expect(snapshot.continuation == nil, "a pending teacher has no interrupted turn to resume")
    }
  }

  @Test func snapshotCarriesACourseLessonAndTypedGoalsHaveNone() throws {
    let base = "{\"id\":\"\(id)\",\"revision\":4,\"history\":[],\"phase\":\"probe\","
      + "\"continuation\":\"teacher\",\"recovery\":{\"kind\":\"none\"}"
    let lesson = ",\"lesson\":{\"course\":\"tides-5f3a9c21\",\"goal\":\"Explain the bulges.\","
      + "\"lesson\":\"c1-l1\",\"number\":\"1.1\",\"title\":\"The Moon and the ocean\"}"
    let withLesson = try WireMapping.snapshot(
      decode(Components.Schemas.Snapshot.self, base + lesson + "}"))
    #expect(withLesson.lesson == SessionLesson(
      course: CourseID("tides-5f3a9c21"), lesson: "c1-l1", number: "1.1",
      title: "The Moon and the ocean", goal: "Explain the bulges."))
    #expect(try WireMapping.snapshot(
      decode(Components.Schemas.Snapshot.self, base + "}")).lesson == nil)
  }

  @Test func savedSessionPhaseMapsTeachAsStarted() async throws {
    let phases = ["probe": false, "plan": true, "teach": true]
    for (phase, completed) in phases {
      let wire = #"""
      {"id":"\#(id)","mechanics":"choice","phase":"\#(phase)","createdAt":1,"updatedAt":2,"revision":3,"title":"Goal"}
      """#
      let saved = try decode(Components.Schemas.SavedLearningSession.self, wire)
      #expect((saved.phase.value1 == nil) == completed)
    }
  }

  @Test(arguments: [("read", LabMaterial.Source.read), ("chosen", LabMaterial.Source.chosen)])
  func labMaterialKeepsItsSourceSoReadingIsNeverAChoice(
    wireSource: String, source: LabMaterial.Source
  ) throws {
    let wire = #"""
    {"kind":"lab-material","id":"m","lab":"cache-stampede","source":"\#(wireSource)","text":"# Spec"}
    """#
    #expect(try item(wire) == .labMaterial(
      id: "m", material: .init(lab: "cache-stampede", source: source, text: "# Spec")))
  }

  @Test(arguments: [("read", SourceRead.Tool.read), ("ls", SourceRead.Tool.list),
                    ("find", SourceRead.Tool.find), ("grep", SourceRead.Tool.search), (
                      "pdf",
                      SourceRead.Tool.pdf
                    ), ("web_search", .webSearch), ("web_fetch", .webFetch),
                    ("archive_list", .list), ("archive_read", .read), ("archive_pdf", .pdf)])
  func sourceReadKeepsWhatTheTutorReceived(wireTool: String, tool: SourceRead.Tool) throws {
    let wire = #"""
    {"kind":"source-read","id":"s","tool":"\#(wireTool)","target":"~/notes/a.md","text":"line"}
    """#
    #expect(try item(wire) == .sourceRead(
      id: "s", source: .init(tool: tool, target: "~/notes/a.md", text: "line")))
  }

  @Test func webFetchKeepsItsOptionalPageTitle() throws {
    let wire = #"""
    {"kind":"source-read","id":"web","tool":"web_fetch","target":"https://example.com/track","title":"System Design Track","text":"# Track"}
    """#
    #expect(try item(wire) == .sourceRead(
      id: "web", source: .init(
        tool: .webFetch, target: "https://example.com/track", text: "# Track",
        title: "System Design Track")))
  }

  @Test func allowedFoldersMapEachStatusAndAnUnreadableList() throws {
    let wire = #"""
    {"folders":[{"path":"/a","status":"available"},{"path":"/b","status":"unavailable"},{"path":"/c","status":"protected"}]}
    """#
    #expect(try WireMapping.allowedFolders(decode(Components.Schemas.AllowedFolders.self, wire))
      == .init(folders: [.init(path: "/a", status: .available),
                         .init(path: "/b", status: .unavailable),
                         .init(path: "/c", status: .protected)]))
    let broken = #"{"folders":[],"problem":"blocked"}"#
    #expect(try WireMapping.allowedFolders(decode(Components.Schemas.AllowedFolders.self, broken))
      == .init(folders: [], problem: "blocked"))
  }

  @Test func agentEndCarriesTheBackendsPhaseAndStanding() throws {
    let wire = #"""
    {"type":"agent_end","revision":5,"phase":"teach","recovery":{"kind":"none"},"plan":{"current":"p1","position":"cache","visited":["load"]}}
    """#
    let update = try WireMapping.update(decode(Components.Schemas.StreamEvent.self, wire))
    guard case .ended(5, nil, .none, let phase, let standing) = update else {
      Issue.record("Expected lifecycle metadata")
      return
    }
    #expect(phase == .teach)
    #expect(standing == PlanStanding(mapID: "p1", position: "cache", visited: ["load"]))
    let bare = #"""
    {"type":"agent_end","revision":5,"phase":"probe","recovery":{"kind":"none"}}
    """#
    guard case .ended(_, _, _, .probe?, nil) = try WireMapping.update(
      decode(Components.Schemas.StreamEvent.self, bare))
    else {
      Issue.record("A session with no map has no standing")
      return
    }
  }

  @Test func snapshotStandingMapsANullPosition() throws {
    let wire = #"""
    {"id":"\#(id)","revision":4,"history":[],"phase":"plan","continuation":"teacher","recovery":{"kind":"none"},"plan":{"current":"p1","position":null,"visited":[]}}
    """#
    let snapshot = try WireMapping.snapshot(decode(Components.Schemas.Snapshot.self, wire))
    #expect(snapshot.standing == PlanStanding(mapID: "p1", position: nil, visited: []))
  }

  @Test func useLabEncodesTheExplicitCatalogIDAndNothingElse() throws {
    let encoded = try JSONEncoder().encode(WireMapping.action(.useLab("cache-stampede")))
    let object = try #require(try JSONSerialization.jsonObject(with: encoded) as? [String: String])
    #expect(object == ["kind": "use-lab", "lab": "cache-stampede"])
  }
}
