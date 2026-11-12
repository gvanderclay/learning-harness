import API
import Foundation
import Testing

@testable import Connection

struct QueuedSteeringWireTests {
  @Test(arguments: [false, true])
  func snapshotDefaultsOldRecordsToNoQueueAndMapsNewWaitingLines(hasQueue: Bool) throws {
    let field = hasQueue ? #", "queuedSteers":[{"id":"input:s","text":"Focus"}]"# : ""
    let json = #"{"id":"learning_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","revision":2,"history":[],"phase":"probe","continuation":"teacher","recovery":{"kind":"none"}\#(field)}"#
    let wire = try JSONDecoder().decode(Components.Schemas.Snapshot.self, from: Data(json.utf8))
    let snapshot = try WireMapping.snapshot(wire)
    #expect(snapshot.queuedSteers == (hasQueue ? [.init(id: "input:s", text: "Focus")] : []))
  }

  @Test func liveQueueEventAndDismissCommandUseTheSameSavedInputIdentity() throws {
    let json = #"{"type":"queued_steers","revision":3,"steers":[{"id":"input:s","text":"Focus"}]}"#
    let event = try JSONDecoder().decode(Components.Schemas.StreamEvent.self, from: Data(json.utf8))
    guard case .queuedSteers(let revision, let steers) = try WireMapping.update(event) else {
      Issue.record("Expected waiting messages")
      return
    }
    #expect(revision == 3)
    #expect(steers == [.init(id: "input:s", text: "Focus")])
    let action = WireMapping.action(.dismissSteer("input:s"))
    let data = try JSONEncoder().encode(action)
    let object = try #require(JSONSerialization.jsonObject(with: data) as? [String: String])
    #expect(object == ["kind": "dismiss-steer", "steer": "input:s"])
  }
}
