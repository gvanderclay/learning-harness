import Connection
import Foundation
import Questions
import Testing

@testable import Session

private let map1 = LearningMap(
  version: 1,
  nodes: [.init(id: "load", title: "Load"), .init(id: "cache", title: "Cache"),
          .init(id: "end", title: "Reserved \"word\" <b>")],
  edges: [.init(from: "load", to: "cache"), .init(from: "cache", to: "end")])
private let map2 = LearningMap(
  version: 2, nodes: [.init(id: "cache", title: "Cache"), .init(id: "ttl", title: "TTL")],
  edges: [.init(from: "cache", to: "ttl")])

private func tagged(_ id: String, node: String, _ kind: TeachingTag.Kind,
                    answered: Bool = false) -> ConversationItem {
  .question(
    id: QuestionID(id), content: .recall(id: QuestionID(id), text: "Q \(id)", details: nil),
    answer: answered ? .recall(text: "A", thinking: nil) : nil,
    reveal: answered ? .recall(committedAnswer: "Key") : nil,
    tag: TeachingTag(nodeID: node, kind: kind))
}

struct LearningPositionTests {
  @Test func positionFollowsTaggedQuestionsAndIgnoresNodesTheMapDropped() {
    let tags = ["load", "load", "cache", "gone", "load", "cache"].map {
      TeachingTag(nodeID: $0, kind: .check)
    }
    let first = LearningPosition(map: map1, tags: tags)
    #expect(first.current == "cache")
    // Earlier stays, as upstream derivePlanStatuses: a revisited current node is also listed.
    #expect(first.visited == ["load", "cache"])
    // A later map without "load" ignores its tags; history keeps them untouched.
    let second = LearningPosition(map: map2, tags: tags)
    #expect(second.current == "cache")
    #expect(second.visited.isEmpty)
    #expect(LearningPosition(map: map1, tags: []) == .none)
    #expect(LearningPosition(map: map2, tags: [.init(nodeID: "load", kind: .predict)]) == .none)
  }

  @Test func diagramUsesSafeNamesEscapesTitlesAndMarksOnlyTheCurrentNode() {
    let source = LearningMapDiagram.source(map1, current: "cache")
    #expect(source.hasPrefix("graph TD\n"))
    #expect(source.contains("n2[\"Reserved #quot;word#quot; #lt;b#gt;\"]"))
    #expect(source.contains("n0 --> n1"))
    #expect(source.contains("class n1 current"))
    #expect(!source.contains("class n0"))
    #expect(LearningMapDiagram.source(map1).contains("classDef") == false)
    // Pinned: QuestionsTests renders this exact shape in the bundled Mermaid.
    let pinned = LearningMap(
      version: 1,
      nodes: [.init(id: "load", title: "Load"),
              .init(id: "end", title: "Reserved \"word\" <b> C#")],
      edges: [.init(from: "load", to: "end")])
    #expect(LearningMapDiagram.source(pinned, current: "end") == [
      "graph TD", "  n0[\"Load\"]",
      "  n1[\"Reserved #quot;word#quot; #lt;b#gt; C#35;\"]", "  n0 --> n1",
      "  classDef current stroke-width:4px,font-weight:bold", "  class n1 current",
    ].joined(separator: "\n"))
    #expect(LearningMapDiagram.label("C# `x`\nline") == "C#35; #96;x#96; line")
    #expect(LearningMapDiagram.label("  ") == "Untitled")
    let hostile = LearningMap(
      version: 1, nodes: [.init(id: "a", title: "A"), .init(id: "a", title: "dup")],
      edges: [.init(from: "a", to: "a"), .init(from: "a", to: "missing")])
    #expect(!LearningMapDiagram.source(hostile).contains("-->"))
    #expect(LearningMapDiagram.fenced(map1).hasPrefix("```mermaid\n"))
  }
}

struct TeachingStateTests {
  private let id = SessionID("learning_" + String(repeating: "a", count: 32))

  private func restored(
    _ history: [ConversationItem], phase: SessionSnapshot.Phase, mode: SessionMode = .teacher,
    recovery: SessionRecovery = .none
  ) -> SessionUpdate {
    .restored(.init(id: id, revision: 3, history: history, phase: phase, continuation: nil,
                    recovery: recovery, mode: mode))
  }

  @Test func phaseAdvancesFromSavedFactsWithoutAnotherSnapshot() {
    var state = SessionState()
    state.apply(restored([], phase: .probe))
    #expect(state.phase == .probe)
    #expect(!state.probeConcluded)
    state.apply(.saved(revision: 4, item: .handoff(
      id: "h", assessment: .init(strands: [.init(name: "S", assessment: "A")]))))
    #expect(state.phase == .plan)
    #expect(state.probeConcluded)
    #expect(!state.assessmentOnly, "learning continues with a teacher")
    state.apply(.saved(revision: 5, item: .plan(id: "p1", map: map1)))
    #expect(state.phase == .plan, "creating the map does not begin teaching")
    #expect(state.position == .none)
    state.apply(.question(
      .recall(id: QuestionID("q1"), text: "Predict", details: nil),
      tag: TeachingTag(nodeID: "load", kind: .predict)))
    #expect(state.phase == .teach)
    #expect(state.position.current == "load")
  }

  @Test func savedPhaseSurvivesAnEmptyHistoryAndLegacyStaysTerminal() {
    var teaching = SessionState()
    teaching.apply(restored([], phase: .teach))
    #expect(teaching.phase == .teach)
    var legacy = SessionState()
    legacy.apply(restored([], phase: .plan, mode: .assessmentOnly))
    #expect(legacy.assessmentOnly)
    var legacyLive = SessionState()
    legacyLive.apply(restored([], phase: .probe, mode: .assessmentOnly))
    legacyLive.apply(.teacherReady(marker: "m", assessment: .init(strands: [])))
    #expect(legacyLive.assessmentOnly)
    var learningLive = SessionState()
    learningLive.apply(restored([], phase: .probe))
    learningLive.apply(.teacherReady(marker: "m", assessment: .init(strands: [])))
    #expect(learningLive.probeConcluded)
    #expect(!learningLive.assessmentOnly)
  }

  @Test func aNewTurnWhileBusyContinuesBusyWithoutLosingTheMap() {
    var state = SessionState()
    state.apply(restored([.plan(id: "p1", map: map1)], phase: .plan))
    state.apply(.started(TurnID("prober")))
    state.apply(.progress(turn: TurnID("prober"), message: "m", text: "closing", replace: false))
    state.apply(.started(TurnID("teacher")))
    #expect(state.isRunning)
    #expect(state.progress.isEmpty)
    state.apply(.progress(turn: TurnID("prober"), message: "m", text: "stale", replace: false))
    #expect(state.progress.isEmpty, "the settled prober turn cannot write teacher progress")
    state.apply(.ended(revision: 6, continuation: nil))
    #expect(!state.isRunning)
    #expect(state.currentMap == map1)
  }

  @Test func teacherQuestionToolsShowTheWritingStatus() {
    var state = SessionState()
    for name in ["quiz", "explain"] {
      state.apply(.writingQuestion(occurrence: "o", name: name))
      #expect(state.writingQuestion)
      state.apply(.ended(revision: 1, continuation: nil))
    }
    state.apply(.writingQuestion(occurrence: "o", name: "plan_init"))
    #expect(!state.writingQuestion)
  }
}

private actor ResumeBackend {
  var submits: [SessionAction] = []
  var loseNext = false
  func lose() { loseNext = true }
  let snapshot: SessionSnapshot
  init(_ snapshot: SessionSnapshot) { self.snapshot = snapshot }
  func watch() -> AsyncThrowingStream<SessionUpdate, any Error> {
    let feed = AsyncThrowingStream<SessionUpdate, any Error>.makeStream()
    feed.continuation.yield(.restored(snapshot))
    feed.continuation.yield(.ended(revision: snapshot.revision, continuation: nil,
                                   recovery: snapshot.recovery, phase: snapshot.phase,
                                   standing: snapshot.standing))
    return feed.stream
  }
  func submit(_ action: SessionAction, _ id: CommandID) throws -> Acceptance {
    submits.append(action)
    if loseNext {
      loseNext = false
      throw URLError(.networkConnectionLost)
    }
    return Acceptance(command: id, revision: snapshot.revision + 1)
  }
  nonisolated var transport: SessionTransport {
    .init(watch: { _ in await self.watch() }, submit: { _, id, action in
      try await self.submit(action, id)
    }, abort: { _ in })
  }
}

@MainActor
struct TeachingModelTests {
  private let id = SessionID("learning_" + String(repeating: "b", count: 32))

  private func open(
    _ history: [ConversationItem], phase: SessionSnapshot.Phase,
    mode: SessionMode = .teacher, recovery: SessionRecovery = .none,
    lab: String? = nil, title: String? = nil, standing: PlanStanding? = nil
  ) async throws -> (SessionModel, ResumeBackend) {
    let backend = ResumeBackend(.init(
      id: id, lab: lab, revision: 4, history: history, phase: phase, continuation: nil,
      recovery: recovery, title: title, mode: mode, standing: standing))
    let model = SessionModel(transport: backend.transport)
    try await model.open(id)
    return (model, backend)
  }

  private let assessment = ConversationItem.handoff(
    id: "h", assessment: .init(strands: [.init(name: "S", assessment: "A")]))

  @Test func learningComposerStaysAvailableAfterTheProbeAndLegacyStaysTerminal() async throws {
    let (learning, _) = try await open([assessment], phase: .plan)
    #expect(learning.canSend)
    #expect(learning.canAnswer)
    #expect(!learning.hasOpenQuestion, "no pending question, so the message field shows")
    #expect(!learning.assessmentOnly)
    #expect(learning.teacherReady)
    let (legacy, _) = try await open([assessment], phase: .plan, mode: .assessmentOnly)
    #expect(!legacy.canSend)
    #expect(!legacy.canContinue)
    #expect(legacy.assessmentOnly)
  }

  @Test func anOpenQuestionBlocksTheComposerEvenWhenItIsACollapsedCheck() async throws {
    let (model, _) = try await open(
      [assessment, .plan(id: "p", map: map1), tagged("c1", node: "load", .check)], phase: .teach)
    #expect(!model.canSend)
    #expect(model.canAnswer)
    #expect(model.hasOpenQuestion, "the pending check replaces the message field")
    #expect(model.phase == .teach)
    guard case .question(let card) = try #require(model.entries.last).content else {
      Issue.record("expected check")
      return
    }
    #expect(card.role == .check)
    #expect(card.needsReveal)
    let reading = SessionReadingContent(entries: model.entries, progress: "")
    #expect(reading.pending === card, "an unanswered check is pending, not part of the page")
    card.reveal()
    #expect(!card.needsReveal)
  }

  @Test func teacherDecisionsFollowReadingButPlanConfirmationStaysOpen() async throws {
    let ask = ConversationItem.question(
      id: QuestionID("decision"),
      content: .ask(id: QuestionID("decision"), text: "Which direction?", details: nil,
                    choices: [], multiSelect: false),
      answer: nil, reveal: nil, tag: nil)
    let (planning, _) = try await open([assessment, ask], phase: .plan)
    guard case .question(let confirmation) = try #require(planning.entries.last).content else {
      Issue.record("Expected plan confirmation")
      return
    }
    #expect(!confirmation.needsReveal)
    let (teaching, _) = try await open([assessment, ask], phase: .teach)
    guard case .question(let decision) = try #require(teaching.entries.last).content else {
      Issue.record("Expected teaching decision")
      return
    }
    #expect(decision.needsReveal)
    decision.reveal()
    decision.draft.text = "Keep this direction."
    try await teaching.open(id)
    guard case .question(let restored) = try #require(teaching.entries.last).content else {
      Issue.record("Expected restored teaching decision")
      return
    }
    #expect(restored === decision)
    #expect(!restored.needsReveal)
    #expect(restored.draft.text == "Keep this direction.")
  }

  @Test func reopeningNeverStartsTheTeacherAndOffersExplicitContinue() async throws {
    let (model, backend) = try await open(
      [assessment], phase: .plan, recovery: .teacherPending)
    #expect(model.teacherPending)
    #expect(model.canContinue)
    #expect(!model.canSend, "send waits for the explicit Continue")
    #expect(await backend.submits.isEmpty)
    try await model.continueInterrupted()
    #expect(await backend.submits == [.continueInterrupted])
    let (legacy, _) = try await open(
      [assessment], phase: .plan, mode: .assessmentOnly, recovery: .teacherPending)
    #expect(!legacy.canContinue, "a legacy record never gets a teacher")
  }

  @Test func historicalCardsAndTagsSurviveASnapshotThatDroppedTheirNode() async throws {
    let answered = tagged("c1", node: "load", .check, answered: true)
    let (model, _) = try await open(
      [assessment, .plan(id: "p1", map: map1), answered, .plan(id: "p2", map: map2)],
      phase: .teach)
    // "load" no longer exists on the latest map: position ignores it.
    #expect(model.positionTitle == nil)
    guard case .question(let card) = model.entries[2].content else {
      Issue.record("expected answered check")
      return
    }
    #expect(card.result != nil)
    #expect(card.role == .check)
    let reading = SessionReadingContent(
      entries: model.entries, progress: "", position: model.learningPosition)
    let section = try #require(reading.sections.first { $0.id == "saved:c1" })
    #expect(section.blocks.first?.kind == .review)
    #expect(section.blocks.first?.text == "Check")
  }

  @Test func readingShowsLatestMapWithPositionAndKeepsEarlierVersionsDisclosed() async throws {
    let (model, _) = try await open(
      [assessment, .plan(id: "p1", map: map1), .plan(id: "p2", map: map2),
       tagged("q1", node: "cache", .predict, answered: true)], phase: .teach)
    let reading = SessionReadingContent(
      entries: model.entries, progress: "", position: model.learningPosition)
    let early = try #require(reading.sections.first { $0.id == "saved:p1" })
    #expect(early.blocks.first == .init(.label, "Earlier map"))
    #expect(early.blocks.contains { $0.kind == .disclosure && !$0.children.isEmpty })
    #expect(!early.expanded)
    let latest = try #require(reading.sections.first { $0.id == "saved:p2" })
    #expect(latest.blocks.first == .init(.heading, "Learning map"))
    #expect(latest.blocks[1].text.contains("class n0 current"))
    #expect(latest.blocks.last == .init(.label, "You are here: Cache"))
    #expect(!latest.blocks.contains { $0.kind == .disclosure })
    #expect(model.positionTitle == "Cache")
    #expect(model.learningPosition.visited.isEmpty)
  }

  @Test func earlierMapDisclosureIsRemembered() async throws {
    let (model, _) = try await open(
      [.plan(id: "p1", map: map1), .plan(id: "p2", map: map2)], phase: .plan)
    model.setDisclosure("saved:p1", expanded: true)
    #expect(model.expandedDisclosures == ["p1"])
    let reading = SessionReadingContent(
      entries: model.entries, progress: "", expandedDisclosures: model.expandedDisclosures)
    #expect(reading.sections[0].expanded)
    #expect(!reading.sections[1].expanded)
    model.setDisclosure("saved:p1", expanded: false)
    #expect(model.expandedDisclosures.isEmpty)
    model.setDisclosure("saved:missing", expanded: true)
    #expect(model.expandedDisclosures.isEmpty)
  }

  @Test func phaseAndRolesPreserveCardIdentityAcrossSnapshots() async throws {
    let (model, _) = try await open(
      [assessment, tagged("p", node: "load", .predict)], phase: .teach)
    guard case .question(let first) = try #require(model.entries.last).content else {
      Issue.record("expected prediction")
      return
    }
    #expect(first.role == .predict)
    #expect(!first.needsReveal, "predictions arrive open")
    first.draft.text = "keep"
    try await model.open(id)
    guard case .question(let second) = try #require(model.entries.last).content else {
      Issue.record("expected prediction")
      return
    }
    #expect(first === second)
    #expect(second.draft.text == "keep")
  }
}

@MainActor
struct LabChoiceTests {
  private let id = SessionID("learning_" + String(repeating: "c", count: 32))
  private let assessment = ConversationItem.handoff(
    id: "h", assessment: .init(strands: [.init(name: "S", assessment: "A")]))

  private func open(
    _ history: [ConversationItem], phase: SessionSnapshot.Phase = .plan,
    mode: SessionMode = .teacher, recovery: SessionRecovery = .none, lab: String? = nil,
    standing: PlanStanding? = nil
  ) async throws -> (SessionModel, ResumeBackend) {
    let backend = ResumeBackend(.init(
      id: id, lab: lab, revision: 4, history: history, phase: phase, continuation: nil,
      recovery: recovery, title: "Learn replicas", mode: mode, standing: standing))
    let model = SessionModel(transport: backend.transport)
    try await model.open(id)
    return (model, backend)
  }

  @Test func explicitChoiceSendsOneExactCommandAndNeverInfersFromMaterialOrMaps() async throws {
    let read = ConversationItem.labMaterial(
      id: "m", material: .init(lab: "cache-stampede", source: .read, text: "# Spec"))
    let (model, backend) = try await open([assessment, .plan(id: "p", map: map1), read])
    #expect(model.canUseLab)
    #expect(model.associatedLab == nil, "reading a spec or showing a map associates nothing")
    #expect(await backend.submits.isEmpty)
    try await model.useLab("cache-stampede")
    #expect(await backend.submits == [.useLab("cache-stampede")])
  }

  @Test func refusalsLeaveTheLabUnchangedAndSendNothing() async throws {
    let question = tagged("c1", node: "load", .check)
    let cases: [(String, [ConversationItem], SessionMode, SessionRecovery, String?)] = [
      ("open question", [assessment, question], .teacher, .none, nil),
      ("recovery", [assessment], .teacher, .failed(TurnID("t")), nil),
      ("teacher pending", [assessment], .teacher, .teacherPending, nil),
      ("already associated", [assessment], .teacher, .none, "cache-stampede"),
      ("legacy", [assessment], .assessmentOnly, .none, nil),
    ]
    for (name, history, mode, recovery, lab) in cases {
      let (model, backend) = try await open(
        history, mode: mode, recovery: recovery, lab: lab)
      #expect(model.labChoiceBlock != nil, "\(name)")
      await #expect(throws: ConnectionFailure.self) { try await model.useLab("other-lab") }
      #expect(await backend.submits.isEmpty, "\(name)")
    }
  }

  @Test func idleGoalConversationCanChooseALabBeforeTheAssessment() async throws {
    let (model, backend) = try await open([], phase: .probe)
    #expect(model.canUseLab, "a saved assessment is not a prerequisite for explicit lab choice")
    try await model.useLab("cache-stampede")
    #expect(await backend.submits == [.useLab("cache-stampede")])
  }

  @Test func titleKeepsTheGoalAfterALabIsChosenAndLegacyKeepsItsLab() async throws {
    let (learning, _) = try await open([assessment], lab: "cache-stampede")
    #expect(learning.title == "Learn replicas")
    #expect(learning.associatedLab == "cache-stampede")
    let (legacy, _) = try await open([assessment], mode: .assessmentOnly, lab: "cache-stampede")
    #expect(legacy.associatedLab == nil, "a legacy probe's lab is not a learning association")
  }

  @Test func anUncertainChoiceLocksTheLaneAndKeepsTheExactCommand() async throws {
    let (model, backend) = try await open([assessment])
    await backend.lose()
    await #expect(throws: (any Error).self) { try await model.useLab("cache-stampede") }
    #expect(model.hasPendingCommand)
    #expect(!model.canUseLab)
    #expect(!model.canSend)
    #expect(model.labChoiceBlock == "Check your saved command first.")
    await #expect(throws: ConnectionFailure.self) { try await model.useLab("another-lab") }
    #expect(await backend.submits == [.useLab("cache-stampede")])
  }

  @Test func chosenAndReadSpecsAreInspectableAndOnlyReadSaysItIsNotAChoice() async throws {
    let history: [ConversationItem] = [
      assessment,
      .labMaterial(id: "r", material: .init(lab: "cache-stampede", source: .read, text: "# Read")),
      .labMaterial(
        id: "c", material: .init(lab: "cache-stampede", source: .chosen, text: "# Chosen")),
    ]
    let (model, _) = try await open(history, lab: "cache-stampede")
    model.setDisclosure("saved:c", expanded: true)
    let reading = SessionReadingContent(
      entries: model.entries, progress: "", expandedDisclosures: model.expandedDisclosures)
    let read = try #require(reading.sections.first { $0.id == "saved:r" })
    let chosen = try #require(reading.sections.first { $0.id == "saved:c" })
    #expect(read.blocks.first?.text.contains("does not choose the lab") == true)
    #expect(read.blocks.contains { $0.kind == .disclosure && $0.children.first?.text == "# Read" })
    #expect(!read.expanded)
    #expect(chosen.blocks.first == .init(.label, "You chose the lab: cache-stampede"))
    #expect(chosen.blocks.contains {
      $0.kind == .disclosure && $0.children.first?.text == "# Chosen"
    })
    #expect(chosen.expanded)
  }

  @Test func theBackendsStandingWinsUntilTheMapOrTaggedCardsChange() async throws {
    // The backend counted a tagged call that never became a card: no card exists locally.
    let standing = PlanStanding(mapID: "p1", position: "cache", visited: ["load"])
    let (model, _) = try await open(
      [assessment, .plan(id: "p1", map: map1)], phase: .teach, standing: standing)
    #expect(model.positionTitle == "Cache")
    #expect(model.phase == .teach, "an invalid raw tagged call still began teaching")
    #expect(model.learningPosition.visited == ["load"])
    // A newer map makes the old standing stale: no card tagged it, so nothing is current.
    var state = SessionState()
    state.apply(.restored(.init(
      id: id, revision: 4, history: [.plan(id: "p1", map: map1)], phase: .teach,
      continuation: nil, mode: .teacher, standing: standing)))
    state.apply(.saved(revision: 5, item: .plan(id: "p2", map: map2)))
    #expect(state.position == .none)
    // A new valid tagged card is fresher than the standing from the last settle.
    state.apply(.question(
      .recall(id: QuestionID("q"), text: "Q", details: nil),
      tag: TeachingTag(nodeID: "ttl", kind: .predict)))
    #expect(state.position.current == "ttl")
    // The next settle re-establishes the backend's reckoning.
    state.apply(.ended(
      revision: 6, continuation: nil, phase: .teach,
      standing: PlanStanding(mapID: "p2", position: "cache", visited: [])))
    #expect(state.position.current == "cache")
  }

  @Test func settledPhaseIsAuthoritativeAndNeverMovesBackward() {
    var state = SessionState()
    state.apply(.restored(.init(
      id: id, revision: 1, history: [], phase: .probe, continuation: nil, mode: .teacher)))
    state.apply(.ended(revision: 2, continuation: nil, phase: .teach))
    #expect(state.phase == .teach)
    state.apply(.ended(revision: 3, continuation: nil, phase: .plan))
    #expect(state.phase == .teach)
  }
}
