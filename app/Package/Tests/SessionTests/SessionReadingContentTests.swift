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

  @Test func adjacentReadsShareOneLineAndDisclosure() {
    let roadmap = "~/workspace/SDE-Roadmap"
    let entries: [SessionModel.Entry] = [
      .init(id: "find", content: .sourceRead(.init(
        tool: .find, target: "* in \(roadmap)", text: "README.md"
      ))),
      .init(id: "grep", content: .sourceRead(.init(
        tool: .search, target: "cach in \(roadmap)", text: "README.md:12: caching"
      ))),
      .init(id: "read", content: .sourceRead(.init(
        tool: .read, target: "\(roadmap)/README.md", text: "# Roadmap"
      ))),
      .init(id: "reply", content: .text(author: .tutor, markdown: "Found it.", failed: false)),
      .init(id: "list", content: .sourceRead(.init(
        tool: .list, target: "Allowed folders", text: "SDE-Roadmap/"
      ))),
    ]
    let reading = SessionReadingContent(
      entries: entries, progress: "", expandedDisclosures: ["find"]
    )
    #expect(reading.sections.map(\.id) == ["saved:find", "saved:reply", "saved:list"])
    #expect(reading.sections[0].expanded)
    #expect(reading.sections[0].blocks == [
      .init(.label, "The tutor looked through your files in 3 steps"),
      .init(.disclosure, "Show what the tutor read", children: [
        .init(.label, "Listed the files in SDE-Roadmap"),
        .init(.markdown, "```text\nREADME.md\n```"),
        .init(.label, "Searched SDE-Roadmap for “cach”"),
        .init(.markdown, "```text\nREADME.md:12: caching\n```"),
        .init(.label, "Read README.md in SDE-Roadmap"),
        .init(.markdown, "```text\n# Roadmap\n```"),
      ]),
    ])
    #expect(reading.sections[2].expanded == false)
    #expect(reading.sections[2].blocks == [
      .init(.label, "The tutor listed your allowed folders"),
      .init(.disclosure, "Show what the tutor read", children: [
        .init(.markdown, "```text\nSDE-Roadmap/\n```")
      ]),
    ])
  }

  @Test(arguments: [
    (SourceRead.Tool.find, "*.md in ~/notes", "looked for files matching “*.md” in notes"),
    (.find, "*.md", "looked for files matching “*.md” in your allowed folders"),
    (.search, "join in clauses", "searched your allowed folders for “join in clauses”"),
    (.search, "a in b in /tmp/x", "searched x for “a in b”"),
    (.list, "~", "listed your home folder"),
    (.read, "~/README.md", "read README.md"),
  ])
  func stepLabelsSplitOnlyAPathLikeLocation(
    tool: SourceRead.Tool, target: String, phrase: String
  ) {
    #expect(SourceStep(.init(tool: tool, target: target, text: "")).phrase == phrase)
  }
}
