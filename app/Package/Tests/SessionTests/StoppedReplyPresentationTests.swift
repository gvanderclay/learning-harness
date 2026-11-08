import AppKit
import Connection
import Questions
import Testing

@testable import Session

@Suite(.serialized)
@MainActor
struct StoppedReplyPresentationTests {
  @Test(.timeLimit(.minutes(1)))
  func stoppedComposerExplainsContinueAndKeepsSubmissionLocked() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open(history: [])
    fixture.sink.yield(.ended(
      revision: 0, continuation: TurnID("stopped"), recovery: .aborted(TurnID("stopped"))
    ))
    try await fixture.wait("Stopped reply") { fixture.model.replyAborted }
    try await fixture.wait("Stopped composer layout") {
      fixture.descendants(of: NSTextField.self).contains {
        $0.placeholderString == "Continue the stopped reply first" && !$0.isEnabled
      }
    }
    let field = try #require(fixture.descendants(of: NSTextField.self).first {
      $0.placeholderString == "Continue the stopped reply first"
    })
    #expect(field.placeholderString == "Continue the stopped reply first")
    #expect(field.isEnabled == false)
    #expect(fixture.model.canSend == false)
    #expect(fixture.model.canContinue)
    #expect(fixture.model.canRetryReply == false)
  }

  @Test(arguments: ["", " \n\t"])
  func emptyInterruptedReplyIsOneHistoryMarker(text: String) {
    let entries: [SessionModel.Entry] = [
      .init(id: "stopped", content: .text(author: .tutor, markdown: text, failed: true)),
      .init(id: "next", content: .text(author: .tutor, markdown: "Resumed reply", failed: false)),
    ]
    let reading = SessionReadingContent(entries: entries, progress: "")
    #expect(reading.sections.map(\.id) == ["saved:stopped", "saved:next"])
    #expect(reading.sections[0].blocks == [.init(.label, "Reply stopped")])
    #expect(reading.sections[1].blocks == [
      .init(.label, "Tutor"), .init(.markdown, "Resumed reply"),
    ])
    // Rendering never changes the saved entry, including whitespace.
    if case .text(let author, let markdown, let failed) = entries[0].content {
      #expect(author == .tutor)
      #expect(markdown == text)
      #expect(failed)
    } else {
      Issue.record("The saved text entry was replaced")
    }
  }

  @Test func partialInterruptedReplyKeepsItsProseAndIncompleteLabel() {
    let reading = SessionReadingContent(entries: [
      .init(
        id: "partial",
        content: .text(author: .tutor, markdown: "A partial thought", failed: true)
      ),
    ], progress: "")
    #expect(reading.sections[0].blocks == [
      .init(.label, "Tutor"), .init(.markdown, "A partial thought"),
      .init(.label, "Incomplete reply"),
    ])
  }
}
