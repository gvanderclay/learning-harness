import Connection
import Foundation
import Testing

@testable import Session

/// The entry view lays out `LabEntryView.sections(for:)` in order, so these pin what a
/// learner reads first. (An offscreen NSHostingView exposes no accessibility tree to walk.)
@MainActor
struct LabEntryViewTests {
  private let backend = EntryBackend()

  private func loaded(saved: [LabCatalog.SavedSession],
                      memory initial: LabEntryMemory = .init()) async -> LabEntryModel {
    await backend.configure(learningSessions: saved)
    var memory = initial
    let model = LabEntryModel(
      transport: backend.transport,
      persistence: .init(read: { _ in memory }, write: { memory = $1 }),
      open: { _ in }
    )
    await model.load(automaticallyRecoverStart: false)
    return model
  }

  private func saved() throws -> LabCatalog.SavedSession {
    .init(id: try .forLearningCreation(createID: UUID()), mechanics: .recall, completed: false,
          createdAt: 1, updatedAt: 2, title: "Understand replication")
  }

  /// The sidebar lists saved learning, so the start screen does not repeat its top row as a
  /// Resume card (owner, 2026-11-08, "B"; decisions §14).
  @Test func aCurrentLearningSessionIsResumedFromTheSidebarNotACard() async throws {
    let model = await loaded(saved: [try saved()])
    #expect(model.current?.id.isLearning == true)
    #expect(LabEntryView.sections(for: model) == [.newGoal, .savedLearning])
  }

  /// The sidebar does not list legacy probes, so a current probe keeps its Resume card first.
  @Test func aCurrentLegacyProbeKeepsItsResumeCardBeforeTheNewGoal() async throws {
    let probe = LabCatalog.SavedSession(
      id: try .forCreation(lab: "cache", createID: UUID()), mechanics: .recall,
      completed: false, createdAt: 1, updatedAt: 3
    )
    await backend.configure(labs: [
      .init(id: "cache", name: "Cache", goal: "Concurrent misses", sessions: [probe])
    ])
    let model = await loaded(saved: [try saved()])
    #expect(model.current?.id == probe.id)
    #expect(LabEntryView.sections(for: model) == [.resume, .newGoal, .savedLearning])
  }

  @Test func newLearnerStartsAtTheGoal() async {
    let model = await loaded(saved: [])
    #expect(LabEntryView.sections(for: model) == [.newGoal, .savedLearning])
    #expect(model.isFirstLearning)
  }

  @Test func pendingStartShowsOnlyItsRecovery() async throws {
    let pending = LabEntryMemory.StartIntent(mechanics: .recall, text: "Learn caching",
                                             createID: UUID(), commandID: UUID())
    let model = await loaded(saved: [try saved()], memory: .init(pending: pending))
    #expect(model.hasPendingStart)
    #expect(model.isFirstLearning == false)
    #expect(model.loadingMessage == "Restoring your start…")
    #expect(LabEntryView.sections(for: model) == [.newGoal])
  }

  @Test func returningLearnerDoesNotGetTheFirstLaunchIntroduction() async throws {
    let model = await loaded(saved: [try saved()])
    #expect(model.isFirstLearning == false)
  }

  @Test func aSavedLegacyProbeCountsAsPreviousLearning() async throws {
    let probe = LabCatalog.SavedSession(
      id: try .forCreation(lab: "cache", createID: UUID()), mechanics: .recall,
      completed: true, createdAt: 1, updatedAt: 2
    )
    await backend.configure(labs: [
      .init(id: "cache", name: "Cache", goal: "Concurrent misses", sessions: [probe])
    ])
    let model = await loaded(saved: [])
    #expect(model.isFirstLearning == false)
  }

  @Test(arguments: [true, false])
  func unavailableRecordsAreNotMistakenForFirstLaunch(learning: Bool) async {
    var transport = backend.transport
    transport.catalog = {
      .init(storeID: String(repeating: "a", count: 64), mechanics: .recall,
            labs: [.init(id: "cache", name: "Cache", goal: "Concurrent misses", sessions: [],
                         unavailableSessions: learning ? 0 : 1)],
            unavailableLearningSessions: learning ? 1 : 0)
    }
    let model = LabEntryModel(
      transport: transport,
      persistence: .init(read: { _ in .init() }, write: { _, _ in }), open: { _ in }
    )
    #expect(model.isFirstLearning == false, "Loading has not established an empty store")
    await model.load()
    #expect(model.isFirstLearning == false)
  }

  @Test func capabilitySummaryIsOneSentenceAndKeepsTheFullDetails() {
    let summary = LearningIntroductionView.capabilitySummary
    // Decisions §13: the start screen says the tutor can read text files in allowed folders.
    #expect(summary.contains("text files and PDFs in folders you allow in Settings"))
    #expect(summary.contains("no execution or research tools"))
    #expect(summary.count <= 120)
    // Nothing truthful is dropped: the full paragraph stays behind the disclosure.
    let details = LearningIntroductionView.capabilityDetails
    for claim in ["proposes a route as a map", "waits for your approval or changes",
                  "list your course's labs and read a lab's spec",
                  "reading one does not choose it", "stays visible in the conversation",
                  "text files and PDFs in folders you allow in Settings",
                  "no execution or research tools"] {
      #expect(details.contains(claim), "\(claim)")
    }
  }
}
