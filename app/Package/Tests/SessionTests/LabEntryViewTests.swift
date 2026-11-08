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

  @Test func returningLearnerReadsResumeBeforeTheNewGoal() async throws {
    let model = await loaded(saved: [try saved()])
    #expect(model.current != nil)
    #expect(LabEntryView.sections(for: model) == [.resume, .newGoal, .savedLearning])
  }

  @Test func newLearnerStartsAtTheGoal() async {
    let model = await loaded(saved: [])
    #expect(LabEntryView.sections(for: model) == [.newGoal, .savedLearning])
  }

  @Test func pendingStartShowsOnlyItsRecovery() async throws {
    let pending = LabEntryMemory.StartIntent(mechanics: .recall, text: "Learn caching",
                                             createID: UUID(), commandID: UUID())
    let model = await loaded(saved: [try saved()], memory: .init(pending: pending))
    #expect(model.hasPendingStart)
    #expect(LabEntryView.sections(for: model) == [.newGoal])
  }

  @Test func capabilitySummaryIsOneSentenceAndKeepsTheFullDetails() {
    let summary = LearningIntroductionView.capabilitySummary
    // Decisions §13: the start screen says the tutor can read text files in allowed folders.
    #expect(summary.contains("text files in folders you allow in Settings"))
    #expect(summary.contains("no execution or research tools"))
    #expect(summary.count <= 120)
    // Nothing truthful is dropped: the full paragraph stays behind the disclosure.
    let details = LearningIntroductionView.capabilityDetails
    for claim in ["proposes a route as a map", "waits for your approval or changes",
                  "list your course's labs and read a lab's spec",
                  "reading one does not choose it", "stays visible in the conversation",
                  "text files in folders you allow in Settings",
                  "no execution or research tools"] {
      #expect(details.contains(claim), "\(claim)")
    }
  }
}
