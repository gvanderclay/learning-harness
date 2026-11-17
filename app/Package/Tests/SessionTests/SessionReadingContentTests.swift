import Connection
import Questions
import Testing

@testable import Session

@MainActor
struct SessionReadingContentTests {
  @Test(arguments: [false, true])
  func measuredForecastStaysLiteralBesideACollapsedTransferOnRestore(recall: Bool) async throws {
    let prediction = "1 fetch; confidence 73%; because *callers share* a promise.\nNo new measurement yet."
    let transferID = QuestionID("transfer")
    let stem = "Two processes keep separate promises. What can each guard establish?"
    let transfer: QuestionPresentation = recall
      ? .recall(id: transferID, text: stem, details: nil)
      : .probe(id: transferID, text: stem, details: nil,
               choices: [.init(value: "local", label: "One in-flight fetch per process")],
               multiSelect: false)
    let snapshot = SessionSnapshot(
      id: SessionID("measured-reading"), lab: "cache-stampede", revision: 12,
      history: [
        .question(
          id: QuestionID("forecast"),
          content: .ask(id: QuestionID("forecast"), text: "Predict the run.", details: nil,
                        choices: [], multiSelect: false),
          answer: .ask(values: [], text: prediction, other: nil, thinking: nil),
          reveal: RevealPresentation.none
        ),
        .text(
          id: "gap",
          author: .learner,
          text: "No gap in this window; other processes unmeasured.",
          failed: false
        ),
        .question(id: transferID, content: transfer, answer: nil, reveal: nil,
                  tag: .init(nodeID: "shared", kind: .check)),
      ], phase: .teach, continuation: nil
    )

    // Exercise production open/snapshot-to-card mapping with an in-memory feed, no window.
    func restored() async throws -> SessionModel {
      let model = SessionModel(transport: .init(
        watch: { _ in
          AsyncThrowingStream { feed in
            feed.yield(.restored(snapshot))
            feed.yield(.ended(revision: snapshot.revision, continuation: nil,
                              phase: snapshot.phase))
          }
        },
        submit: { _, _, _ in throw ConnectionFailure.invalidResponse }, abort: { _ in }
      ))
      try await model.open(snapshot.id)
      return model
    }
    let model = try await restored()
    defer { model.close() }
    let reading = SessionReadingContent(entries: model.entries, progress: "")
    let card = try #require(reading.pending)
    #expect(card.id == CardID(transferID.value))
    #expect(card.role == .check)
    #expect(card.needsReveal)
    #expect(model.hasOpenQuestion)
    #expect(reading.sections.map(\.id) == ["saved:forecast", "saved:gap"])
    let review = try #require(reading.sections.first?.blocks.first)
    let response = try #require(review.children.first { $0.kind == .response })
    #expect(response.state == nil, "typed run confidence is not a grade or quiz slider")
    #expect(response.children == [.init(.plain, "“\(prediction)”")])
    #expect(reading.sections[1].blocks.last?.kind == .plain)

    card.reveal()
    #expect(card.needsReveal == false)
    let reopened = try await restored()
    defer { reopened.close() }
    let reopenedReading = SessionReadingContent(entries: reopened.entries, progress: "")
    #expect(reopenedReading.pending?.needsReveal == true, "reveal is window memory only")
    #expect(reopenedReading.sections == reading.sections)
  }

  @Test func emptyTutorProseDoesNotCreateAnEmptyTrailingTurn() {
    let entries: [SessionModel.Entry] = [
      .init(id: "learner", content: .text(author: .learner, markdown: "Hello", failed: false)),
      .init(id: "empty", content: .text(author: .tutor, markdown: "  \n", failed: false)),
      .init(id: "failed", content: .text(author: .tutor, markdown: "", failed: true)),
    ]
    let reading = SessionReadingContent(entries: entries, progress: " \n", progressMessage: "live")
    #expect(reading.sections.map(\.id) == ["saved:learner", "saved:failed"])
    #expect(reading.sections.last?.blocks == [.init(.label, "Reply didn't finish")])
  }

  @Test func historyPreservesOrderAssessmentAndTransientIdentity() {
    let entries: [SessionModel.Entry] = [
      .init(id: "progress", content: .text(author: .learner, markdown: "Hello", failed: false)),
      .init(id: "reply", content: .text(author: .tutor, markdown: "Reply", failed: true)),
      .init(id: "tool", content: .interruptedTool("Interrupted tool")),
      .init(id: "assessment", content: .handoff(.init(
        strands: [.init(name: "Strand", assessment: "Evidence")], summary: "Summary",
        forLearner: nil
      ))),
    ]
    let reading = SessionReadingContent(entries: entries, progress: "Partial")
    #expect(reading.pending == nil)
    #expect(reading.sections.map(\.id) == [
      "saved:progress", "saved:reply", "saved:tool", "saved:assessment", "progress",
    ])
    #expect(reading.sections[0].blocks == [.init(.plain, "Hello")])
    #expect(reading.sections[0].author == .learner)
    #expect(reading.sections[1].author == .tutor)
    #expect(reading.sections[4].author == .tutor)
    #expect(reading.sections[1].blocks.last == .init(.label, "Incomplete reply"))
    #expect(reading.sections[2].blocks == [.init(.label, "Interrupted tool")])
    #expect(reading.sections[3].blocks == [
      .init(.heading, "Your starting point"), .init(.subheading, "Strand"),
      .init(.markdown, "Evidence"), .init(.markdown, "Summary"),
    ])
    #expect(reading.sections[4].blocks == [.init(.markdown, "Partial")])
  }

  @Test func disclosureChangesOnlyItsSavedCard() async throws {
    let savedQuestion = QuestionPresentation.recall(
      id: QuestionID("saved"), text: "Saved", details: nil
    )
    let pendingQuestion = QuestionPresentation.recall(
      id: QuestionID("pending"), text: "Pending", details: nil
    )
    let model = SessionModel(transport: .init(
      watch: { session in
        AsyncThrowingStream { feed in
          feed.yield(.restored(.init(
            id: session, revision: 0, history: [
              .question(id: savedQuestion.id, content: savedQuestion,
                        answer: .recall(text: "Answer", thinking: nil),
                        reveal: .recall(committedAnswer: "Key")),
              .question(id: pendingQuestion.id, content: pendingQuestion, answer: nil, reveal: nil),
            ], phase: .probe, continuation: nil
          )))
          feed.yield(.ended(revision: 0, continuation: nil))
        }
      },
      submit: { _, _, _ in throw ConnectionFailure.invalidResponse }, abort: { _ in }
    ))
    defer { model.close() }
    try await model.open(SessionID("disclosure"))
    guard case .question(let saved) = model.entries[0].content,
          case .question(let pending) = model.entries[1].content else {
      Issue.record("Expected saved and pending cards")
      return
    }
    model.setDisclosure("saved:saved", expanded: true)
    model.setDisclosure("saved:pending", expanded: true)
    model.setDisclosure("missing", expanded: false)
    #expect(saved.explanationExpanded)
    #expect(pending.explanationExpanded == false)
    #expect(model.reading.sections[0].expanded)
  }

  /// A course lesson hands over its material, so a tool read in one is labelled as outside it.
  /// Typed-goal sessions keep their unchanged presentation.
  @Test func theOutsideReadingLineFollowsTheSnapshotLesson() async throws {
    func blocks(_ lesson: SessionLesson?) async throws -> [LessonBlock] {
      let snapshot = SessionSnapshot(
        id: SessionID("course-lesson"), revision: 1,
        history: [
          .sourceRead(id: "read", source: .init(
            tool: .read, target: "~/notes/tides.md", text: "# Tides"
          )),
        ],
        phase: .probe, continuation: nil, lesson: lesson
      )
      let model = SessionModel(transport: .init(
        watch: { _ in
          AsyncThrowingStream { feed in
            feed.yield(.restored(snapshot))
            feed.yield(.ended(revision: 1, continuation: nil))
          }
        },
        submit: { _, _, _ in throw ConnectionFailure.invalidResponse }, abort: { _ in }
      ))
      defer { model.close() }
      try await model.open(snapshot.id)
      return model.reading.sections.first?.blocks ?? []
    }
    #expect(try await blocks(nil).map(\.kind) == [.process], "Typed-goal sessions are unchanged")
    let lesson = SessionLesson(
      course: CourseID("tides-5f3a9c21"), lesson: "c1-l1", number: "1.1",
      title: "The Moon and the ocean", goal: "Explain the bulges."
    )
    let labelled = try await blocks(lesson)
    #expect(labelled.map(\.kind) == [.process, .label])
    #expect(labelled.last == .init(.label, "Outside this lesson's material"))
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
      .init(.process, "Looked through your files · 3 steps", children: [
        .init(.output, "README.md", children: [.init(.label, "Listed the files in SDE-Roadmap")]),
        .init(.output, "README.md:12: caching", children: [
          .init(.label, "Searched SDE-Roadmap for “cach”"),
        ]),
        .init(.output, "# Roadmap", children: [.init(.label, "Read README.md in SDE-Roadmap")]),
      ]),
    ])
    #expect(reading.sections[2].expanded == false)
    #expect(reading.sections[2].blocks == [
      .init(.process, "Looked through your files · 1 step", children: [
        .init(.output, "SDE-Roadmap/", children: [.init(.label, "Listed your allowed folders")])
      ]),
    ])
  }

  @Test(arguments: [
    ([SourceRead.Tool.read, .pdf], "Looked through your files · 2 steps"),
    ([.webSearch, .webFetch], "Looked on the web · 2 steps"),
    ([.find, .webFetch], "Looked through your files and the web · 2 steps"),
    ([.webSearch], "Looked on the web · 1 step"),
    ([.webFetch], "Read System Design Track"),
  ])
  func sourceSummaryNamesTheGroupContents(tools: [SourceRead.Tool], summary: String) {
    let sources = tools.map {
      SourceRead(tool: $0, target: "https://example.com/track", text: "**Literal**",
                 title: "System Design Track")
    }
    let section = SessionReadingContent.sourceSection(id: "web", sources, expanded: false)
    #expect(section.blocks.first?.text == summary)
    #expect(section.blocks.first?.children.count == tools.count)
    #expect(section.blocks.first?.children.allSatisfy { $0.kind == .output } == true)
  }

  @Test(arguments: [
    (SourceRead.Tool.webSearch, "system design in practice", nil,
     "searched the web for “system design in practice”"),
    (.webFetch, "https://example.com/track", "  System Design Track  ", "read System Design Track"),
    (.webFetch, "https://example.com/track", "", "read example.com"),
    (.webFetch, "https://example.com/track", " \n ", "read example.com"),
    (.webFetch, "https://example.com/track", nil, "read example.com"),
  ])
  func webStepLabelsUseTheSavedQueryOrPageTitle(
    tool: SourceRead.Tool, target: String, title: String?, phrase: String
  ) {
    let source = SourceRead(tool: tool, target: target, text: "**Literal**", title: title)
    #expect(SourceStep(source).phrase == phrase)
    if tool == .webFetch {
      let section = SessionReadingContent.sourceSection(id: "web", [source], expanded: false)
      #expect(section.blocks.first?.text == SourceStep(source).title)
    }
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
