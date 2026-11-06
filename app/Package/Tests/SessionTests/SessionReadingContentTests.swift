import Connection
import Questions
import Testing

@testable import Session

@MainActor
struct SessionReadingContentTests {
  @Test func historyPreservesOrderAssessmentAndTransientIdentity() {
    let entries: [SessionModel.Entry] = [
      .init(id: "progress", content: .text(author: .learner, markdown: "Hello", failed: false)),
      .init(id: "reply", content: .text(author: .tutor, markdown: "Reply", failed: true)),
      .init(id: "tool", content: .interruptedTool("Interrupted tool")),
      .init(id: "assessment", content: .handoff(.init(
        strands: [.init(name: "Strand", assessment: "Evidence")], summary: "Summary"
      ))),
    ]
    let reading = SessionReadingContent(entries: entries, progress: "Partial")
    #expect(reading.pending == nil)
    #expect(reading.sections.map(\.id) == [
      "saved:progress", "saved:reply", "saved:tool", "saved:assessment", "progress",
    ])
    #expect(reading.sections[0].blocks == [.init(.label, "You"), .init(.markdown, "Hello")])
    #expect(reading.sections[1].blocks.last == .init(.label, "Incomplete reply"))
    #expect(reading.sections[2].blocks == [.init(.label, "Interrupted tool")])
    #expect(reading.sections[3].blocks == [
      .init(.heading, "Your starting point"), .init(.subheading, "Strand"),
      .init(.markdown, "Evidence"), .init(.markdown, "Summary"),
    ])
    #expect(reading.sections[4].blocks == [.init(.label, "Tutor"), .init(.markdown, "Partial")])
  }

  @Test func disclosureChangesOnlyItsSavedCard() {
    let saved = QuestionCard(id: CardID("saved"), content: .recall(text: "Saved", details: nil),
                             restored: .recall(answer: "Answer", committed: "Key", thinking: nil))
    let pending = QuestionCard(
      id: CardID("pending"),
      content: .recall(text: "Pending", details: nil),
      restored: nil
    )
    let entries: [SessionModel.Entry] = [
      .init(id: "saved", content: .question(saved)), .init(
        id: "pending",
        content: .question(pending)
      ),
    ]
    SessionReadingContent.setDisclosure("saved:saved", expanded: true, entries: entries)
    SessionReadingContent.setDisclosure("saved:pending", expanded: true, entries: entries)
    SessionReadingContent.setDisclosure("missing", expanded: false, entries: entries)
    #expect(saved.explanationExpanded)
    #expect(pending.explanationExpanded == false)
    #expect(SessionReadingContent(entries: entries, progress: "").sections[0].expanded)
  }
}
