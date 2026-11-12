import API
import Foundation
import Testing
@testable import Connection

struct PracticeWireMappingTests {
  @Test func problemHasOnlyItsPublicStatementAndConclusionCarriesTheCommittedSolution() throws {
    let problem = try JSONDecoder().decode(Components.Schemas.HistoryItem.self, from: Data(#"""
    {"id":"p","kind":"practice-problem","statement":"A fresh problem"}
    """#.utf8))
    #expect(try WireMapping.item(problem) == .practiceProblem(
      id: "p",
      statement: "A fresh problem"
    ))
    let concluded = try JSONDecoder().decode(Components.Schemas.HistoryItem.self, from: Data(#"""
    {"id":"c","kind":"practice-conclusion","problemId":"p","outcome":"solvedWithHints","verdict":"Shared work","solution":"The original commitment","mode":"recall","targets":["n"],"rung":"R1","missClass":"cue","retest":true}
    """#.utf8))
    guard case .practiceConclusion(let id, let result) = try WireMapping.item(concluded) else {
      Issue.record("Expected conclusion"); return
    }
    #expect(id == "c")
    #expect(result.problemID == "p")
    #expect(result.solution == "The original commitment")
    #expect(result.outcomeLabel == "Solved with hints")
    #expect(result.retest)
    let snapshot = try JSONDecoder().decode(Components.Schemas.Snapshot.self, from: Data(#"""
    {"id":"learning_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","revision":1,"continuation":"teacher","phase":"practice","history":[],"recovery":{"kind":"none"}}
    """#.utf8))
    #expect(try WireMapping.snapshot(snapshot).phase == .practice)
  }
}
