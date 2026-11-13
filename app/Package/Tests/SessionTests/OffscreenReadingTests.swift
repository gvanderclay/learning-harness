import AppKit
import Connection
import Testing
import WebKit

@testable import Session
@testable import WebKitTestSupport

// AppKit window/layout lifecycle is process-global; do not run hidden windows concurrently.
@Suite(.serialized)
@MainActor
struct OffscreenReadingTests {
  @Test(.timeLimit(.minutes(1)))
  func practiceRendersTheProblemThinkingAndAuthoritativeRevealInTheExistingReader() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open(history: [
      .practiceProblem(id: "practice-problem", statement: "Ten callers miss the same key."),
      .text(id: "thinking", author: .learner, text: "Share the pending promise.", failed: false)
    ], phase: .practice)
    try await fixture.wait("Practice reader must lay out") {
      fixture.geometries.last.map { $0.contentSize.height > 100 } ?? false
    }
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    let deadline = ContinuousClock.now + .seconds(8)
    var text = ""
    while !text.contains("Ten callers") {
      text = try await web.boundedEvaluateJavaScript("document.body.innerText") as? String ?? ""
      guard ContinuousClock.now < deadline else { throw ConnectionFailure.invalidResponse }
      await Task.yield()
    }
    #expect(text.contains("Your thinking"))
    #expect(!text.contains("ORIGINAL COMMITMENT"))
    fixture.sink.yield(.saved(revision: 1, item: .practiceConclusion(id: "conclusion",
                                                                     conclusion: .init(
                                                                       problemID: "practice-problem",
                                                                       outcome: "solvedWithHints",
                                                                       verdict: "Shared the outstanding fetch.",
                                                                       solution: "ORIGINAL COMMITMENT",
                                                                       mode: "recall",
                                                                       targets: [],
                                                                       rung: "R1",
                                                                       missClass: "cue",
                                                                       retest: true
                                                                     ))))
    while !text.contains("ORIGINAL COMMITMENT") {
      text = try await web.boundedEvaluateJavaScript("document.body.innerText") as? String ?? ""
      guard ContinuousClock.now < deadline else { throw ConnectionFailure.invalidResponse }
      await Task.yield()
    }
    #expect(text.contains("Solved with hints"))
    #expect(text.contains("Model solution"))
    #expect(fixture.model.activePracticeProblem == nil)
    #expect(!fixture.window.isVisible)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func appendFollowsOnlyAtBottom(scrollAway: Bool) async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open()
    try await fixture.wait("Initial bottom-follow must complete") {
      guard let geometry = fixture.geometries.last else { return false }
      return geometry.contentSize.height > 2000
        && abs(geometry.contentSize.height - geometry.visibleRect.maxY) < 2
    }
    let native = try #require(fixture.descendants(of: NSScrollView.self).first)
    let initial = try #require(fixture.geometries.last)
    #expect(ReadingScrollGeometry.measure(initial).atBottom)
    #expect(initial.contentInsets.top > 0) // Exercise the titlebar-inset regression.
    let readingOffset = initial.contentOffset.y - (scrollAway ? 1000 : 0)
    if scrollAway {
      try await fixture.scrollNatively(to: readingOffset)
      try await fixture.wait("Native movement must reach SwiftUI geometry") {
        fixture.geometries.last.map { abs($0.contentOffset.y - readingOffset) < 1 } ?? false
      }
    }
    fixture.sink.yield(.started(TurnID("append-turn")))
    try await fixture.wait("Working indicator must shrink the reading viewport") {
      fixture.geometries.last
        .map { $0.containerSize.height < initial.containerSize.height } ?? false
    }
    if scrollAway {
      #expect(abs((fixture.geometries.last?.contentOffset.y ?? 0) - readingOffset) < 1)
    }
    // Same transport path as a saved tutor reply; no replacement view or fake renderer.
    fixture.sink.yield(.saved(revision: 1, item: .text(
      id: "append", author: .tutor, text: OffscreenReadingHost.passages, failed: false
    )))
    try await fixture.wait("Appended reply must increase native content height") {
      fixture.geometries.last
        .map { $0.contentSize.height > initial.contentSize.height + 1000 } ?? false
    }
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    let sectionCount = try await web
      .boundedEvaluateJavaScript("document.querySelectorAll('section').length") as? Int
    #expect(sectionCount == 2)
    // Force pending layout and allow its callbacks before judging the final position.
    fixture.host.layoutSubtreeIfNeeded()
    try await fixture.wait("Native document and reported geometry must agree") {
      guard let geometry = fixture.geometries.last else { return false }
      return abs(native.contentView.bounds.origin.y - geometry.contentOffset.y) < 1
        && abs((native.documentView?.frame.height ?? 0) - geometry.contentSize.height) < 1
    }
    let after = try #require(fixture.geometries.last)
    #expect(ReadingScrollGeometry.measure(after).atBottom == !scrollAway)
    if scrollAway {
      #expect(abs(after.contentOffset.y - readingOffset) < 1)
    } else {
      #expect(abs(after.contentSize.height - after.visibleRect.maxY) < 1)
    }
    fixture.sink.yield(.ended(revision: 1, continuation: nil))
    try await fixture.wait("Working indicator must release viewport space") {
      fixture.geometries.last
        .map { $0.containerSize.height == initial.containerSize.height } ?? false
    }
    if scrollAway {
      #expect(abs((fixture.geometries.last?.contentOffset.y ?? 0) - readingOffset) < 1)
      try await fixture.scrollNatively(to: after.contentSize.height)
      try await fixture.wait("Return to native bottom") {
        fixture.geometries.last.map { ReadingScrollGeometry.measure($0).atBottom } ?? false
      }
      fixture.sink.yield(.saved(revision: 2, item: .text(
        id: "resumed", author: .tutor, text: OffscreenReadingHost.passages, failed: false
      )))
      try await fixture.wait("Returning to bottom must resume following") {
        guard let geometry = fixture.geometries.last else { return false }
        return geometry.contentSize.height > after.contentSize.height + 1000
          && ReadingScrollGeometry.measure(geometry).atBottom
      }
    }
    #expect(fixture.window.isVisible == false)
    #expect(fixture.window.isKeyWindow == false)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [false, true])
  func answerAtBottomFollowsReviewAndGrowingTutorReply(scrollAway: Bool,
                                                       choice: Bool) async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let question: QuestionPresentation = choice ? .probe(
      id: QuestionID("answer-at-bottom"), text: "Why share the in-flight request?", details: nil,
      choices: (1...4)
        .map { .init(value: "\($0)", label: "Choice \($0): share one pending result.") },
      multiSelect: false
    ) : .recall(
      id: QuestionID("answer-at-bottom"), text: "Why share the in-flight request?", details: nil
    )
    try await fixture.open(history: [
      .text(id: "lesson", author: .tutor, text: OffscreenReadingHost.passages, failed: false),
      .question(id: question.id, content: question, answer: nil, reveal: nil),
    ])
    // Exactly at the bottom, not overscrolled: under parallel load the first long geometry can
    // sit past the bottom after the content shrinks, with the bottom correction still
    // queued. Scrolling away then was undone by that correction (9 of 40 full-suite runs).
    try await fixture.settle("Native question must finish layout at the bottom") {
      fixture.geometries.last.map {
        $0.contentSize.height > 2000 && abs($0.contentSize.height - $0.visibleRect.maxY) < 1
      } ?? false
    }
    let initial = try #require(fixture.geometries.last)
    let readingOffset = initial.contentOffset.y - (scrollAway ? 1000 : 0)
    if scrollAway {
      try await fixture.scrollNatively(to: readingOffset)
      // Settled, so a late snap back to the bottom fails here instead of passing unnoticed.
      try await fixture.settle("Reader must move away before answering") {
        fixture.geometries.last.map { abs($0.contentOffset.y - readingOffset) < 1 } ?? false
      }
    }
    let card = try #require(SessionReadingContent(entries: fixture.model.entries, progress: "")
      .pending)
    card.markSubmitting()
    // Only the authoritative saved answer removes the native question and adds its review.
    fixture.sink.yield(.saved(revision: 1, item: .question(
      id: question.id, content: question,
      answer: choice ? .skipped : .recall(
        text: "So callers share one fetch.",
        thinking: nil,
        readingThinking: nil
      ),
      reveal: choice ? nil : .recall(committedAnswer: "Share the work for the same key.")
    )))
    try await fixture.wait("Answered native question must be removed") {
      SessionReadingContent(entries: fixture.model.entries, progress: "").pending == nil
    }
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    var reviews = 0
    let deadline = ContinuousClock.now + .seconds(8)
    while reviews == 0, ContinuousClock.now < deadline {
      reviews = try await web
        .boundedEvaluateJavaScript("document.querySelectorAll('.lesson-review').length") as? Int ??
        0
      try await Task.sleep(for: .milliseconds(10))
    }
    try #require(reviews == 1)
    fixture.sink.yield(.started(TurnID("answer-reply")))
    fixture.sink.yield(.progress(turn: TurnID("answer-reply"), message: "reply",
                                 text: OffscreenReadingHost.passages, replace: false))
    try await fixture.wait("Tutor growth must follow only a reader at the bottom") {
      guard let g = fixture.geometries.last else { return false }
      return g.contentSize.height > initial.contentSize.height + 1000
        && ReadingScrollGeometry.measure(g).atBottom == !scrollAway
    }
    let growing = try #require(fixture.geometries.last)
    fixture.sink.yield(.saved(revision: 2, item: .text(
      id: "reply", author: .tutor, text: OffscreenReadingHost.passages, failed: false
    )))
    fixture.sink.yield(.ended(revision: 2, continuation: nil))
    try await fixture.wait("Settled tutor reply must stay at the bottom") {
      guard let g = fixture.geometries.last else { return false }
      return g.containerSize.height > growing.containerSize.height
        && ReadingScrollGeometry.measure(g).atBottom == !scrollAway
    }
    let replyGeometry = try #require(fixture.geometries.last)
    let next = QuestionPresentation.recall(
      id: QuestionID("next-question"), text: "What changes for a second key?", details: nil
    )
    fixture.sink.yield(.saved(revision: 3, item: .question(
      id: next.id, content: next, answer: nil, reveal: nil
    )))
    try await fixture.settle("The next question must follow only the at-bottom reader") {
      guard let g = fixture.geometries.last else { return false }
      return g.contentSize.height > replyGeometry.contentSize.height + 100
        && (abs(g.contentSize.height - g.visibleRect.maxY) < 1) == !scrollAway
    }
    if scrollAway {
      #expect(abs((fixture.geometries.last?.contentOffset.y ?? 0) - readingOffset) < 1)
    }
    #expect(fixture.window.isVisible == false)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true], ["answer", "skip", "check"])
  func shortProbeBatchFollowsTheNextQuestion(scrollAway: Bool, resolution: String) async throws {
    let skip = resolution == "skip"
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    let first = QuestionPresentation.probe(
      id: QuestionID("first"),
      text: "How many requests reach the database when **N** readers miss? Use $N \\ge 1$.",
      details: nil, choices: [.init(value: "one", label: "One request"),
                              .init(value: "many", label: "Many requests")], multiSelect: false
    )
    let second = QuestionPresentation.probe(
      id: QuestionID("second"),
      text: "After one caller starts a shared read for a key, what do later callers on that key do?",
      details: nil, choices: [.init(value: "duplicate", label: "Start another read"),
                              .init(value: "wait", label: "Wait for the shared read")],
      multiSelect: false
    )
    // The owner's question preview: short history, two sibling questions, no intervening reply.
    fixture.host.frame.size.height = 600
    let prior: [ConversationItem] = scrollAway
      ? [.text(id: "prior", author: .tutor, text: OffscreenReadingHost.passages, failed: false)] :
      []
    try await fixture.open(history: prior + [
      .text(id: "start", author: .learner, text: "Start", failed: false),
      .sourceRead(
        id: "read1",
        source: .init(tool: .read, target: "/reference/guide.txt", text: "Guide")
      ),
      .sourceRead(
        id: "read2",
        source: .init(tool: .read, target: "/reference/notes.txt", text: "Notes")
      ),
      .question(id: first.id, content: first, answer: nil, reveal: nil),
      .question(id: second.id, content: second, answer: nil, reveal: nil,
                tag: resolution == "check" ? TeachingTag(nodeID: "key", kind: .check) : nil),
    ])
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    let deadline = ContinuousClock.now + .seconds(8)
    while try await web
      .boundedEvaluateJavaScript("document.querySelectorAll('section').length") as? Int !=
      (scrollAway ? 3 : 2) {
      try #require(ContinuousClock.now < deadline, "Initial history must render")
      try await Task.sleep(for: .milliseconds(10))
    }
    try await fixture.settle("First card must finish layout") {
      fixture.geometries.last.map { $0.contentSize.height > 400 } ?? false
    }
    // A shorter viewport supplies a genuinely scrollable scroll-away sibling case.
    if scrollAway {
      fixture.host.frame.size.height = 400
      try await fixture.settle("Short viewport must finish layout") {
        fixture.geometries.last.map { $0.contentSize.height > $0.visibleRect.height + 100 } ?? false
      }
      try await fixture.scrollNatively(to: 0)
      try await fixture.settle("Reader must leave bottom") {
        fixture.geometries.last.map { abs($0.contentOffset.y) < 1 } ?? false
      }
    } else {
      try #require(fixture.geometries.last
        .map { ReadingScrollGeometry.measure($0).atBottom } == true)
    }
    fixture.sink.yield(.saved(revision: 1, item: .question(
      id: first.id, content: first,
      answer: skip ? .skipped : .probe(
        values: ["many"],
        dontKnow: false,
        confidence: 50,
        correct: true,
        thinking: nil,
        readingThinking: nil
      ),
      reveal: skip ? nil : .probe(
        correctValues: ["many"],
        explanation: "Independent readers each reach the database."
      )
    )))
    while try await web
      .boundedEvaluateJavaScript("document.querySelectorAll('.lesson-review').length") as? Int !=
      1 {
      try #require(ContinuousClock.now < deadline, "Authoritative answer review must render")
      try await Task.sleep(for: .milliseconds(10))
    }
    try await fixture
      .settle("Sibling question must be visible without pulling back a scrolled-away reader") {
        guard let g = fixture.geometries.last,
              SessionReadingContent(entries: fixture.model.entries, progress: "").pending?.id
                .value == "second"
        else { return false }
        return scrollAway ? abs(g.contentOffset.y) < 1 :
          abs(g.contentSize.height - g.visibleRect.maxY) < 1 || g.contentSize.height <= g
          .visibleRect
          .height
      }
    let pending = try #require(SessionReadingContent(entries: fixture.model.entries, progress: "")
      .pending)
    #expect(pending.needsReveal == (resolution == "check"))
    #expect(!fixture.window.isVisible)
  }

  @Test(.timeLimit(.minutes(1)))
  func growthAboveUnchangedPassagePreservesItsViewportPosition() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open(history: [
      .text(id: "above", author: .tutor, text: "Short introduction.", failed: false),
      .text(id: "reading", author: .tutor, text: OffscreenReadingHost.passages, failed: false),
    ])
    try await fixture.wait("Long transcript must reach bottom") {
      guard let g = fixture.geometries.last,
            let native = fixture.descendants(of: NSScrollView.self).first else { return false }
      return g.contentSize.height > 2000 && ReadingScrollGeometry.measure(g).atBottom
        && abs(native.contentView.bounds.origin.y - g.contentOffset.y) < 1
        && abs((native.documentView?.frame.height ?? 0) - g.contentSize.height) < 1
    }
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    try await fixture.scrollNatively(to: 1000)
    try await fixture.wait("Reader must navigate into the unchanged section") {
      fixture.geometries.last.map { abs($0.contentOffset.y - 1000) < 1 } ?? false
    }
    let initial = try #require(fixture.geometries.last)
    let before = try #require(try await web.boundedEvaluateJavaScript(
      "document.querySelectorAll('section')[1].getBoundingClientRect().top"
    ) as? Double)
    fixture.sink.yield(.saved(revision: 1, item: .text(
      id: "above", author: .tutor,
      text: String(repeating: "An added paragraph above the reading position.\n\n", count: 12),
      failed: false
    )))
    try await fixture.wait("Changed introduction must increase native height") {
      fixture.geometries.last
        .map { $0.contentSize.height > initial.contentSize.height + 100 } ?? false
    }
    let after = try #require(try await web.boundedEvaluateJavaScript(
      "document.querySelectorAll('section')[1].getBoundingClientRect().top"
    ) as? Double)
    try #require(after > before + 100)
    let desiredOffset = initial.contentOffset.y + after - before
    try await fixture.wait("Anchor correction must preserve the unchanged passage") {
      fixture.geometries.last.map { abs($0.contentOffset.y - desiredOffset) < 1 } ?? false
    }
    let final = try #require(fixture.geometries.last)
    #expect(ReadingScrollGeometry.measure(final).atBottom == false)
    #expect(abs((after - final.contentOffset.y) - (before - initial.contentOffset.y)) < 1)
    #expect(fixture.window.isVisible == false)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func collapsingReadOutputNearTopPreservesTheToolbarTopSpace(alreadyAtTop: Bool) async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open(history: [
      .sourceRead(id: "source", source: .init(
        tool: .read, target: "/allowed/notes.txt",
        text: String(repeating: "A line from the learner's reference file.\n", count: 160)
      )),
      .text(id: "lesson", author: .tutor, text: OffscreenReadingHost.passages, failed: false),
    ])
    try await fixture.wait("Initial long reader must reach the bottom") {
      fixture.geometries.last.map {
        $0.contentSize.height > 2000 && ReadingScrollGeometry.measure($0).atBottom
      } ?? false
    }
    fixture.model.setDisclosure("saved:source", expanded: true)
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    var ready = false
    let deadline = ContinuousClock.now + .seconds(8)
    while !ready, ContinuousClock.now < deadline {
      ready = try await web.boundedEvaluateJavaScript(
        "document.querySelector('details')?.open && document.querySelector('.output-toggle')?.hidden === false"
      ) as? Bool ?? false
      try await Task.sleep(for: .milliseconds(10))
    }
    try #require(ready)
    let collapsed = try #require(fixture.geometries.last)
    // Hidden WebKit does not reliably run requestAnimationFrame; report the real
    // DOM measurement through the same bridge the production resize observer uses.
    _ = try await web.boundedEvaluateJavaScript("""
    document.querySelector('.output-toggle').click();
    window.webkit.messageHandlers.conversationHeight.postMessage(window.measureConversation());
    null;
    """)
    try await fixture.wait("Show all must expand the reference output") {
      fixture.geometries.last.map {
        $0.contentSize.height > collapsed.contentSize.height + 1000
          && ReadingScrollGeometry.measure($0).atBottom
      } ?? false
    }
    let expanded = try #require(fixture.geometries.last)
    try #require(expanded.contentInsets.top > 0)
    let top = -expanded.contentInsets.top
    let readingOffset = alreadyAtTop ? top : 100
    try await fixture.scrollNatively(to: readingOffset)
    try await fixture.wait("Reader must reach the top area before collapsing") {
      fixture.geometries.last.map { abs($0.contentOffset.y - readingOffset) < 1 } ?? false
    }
    // The pressed control moves far above its old position. Its requested correction
    // exceeds the native top boundary, so the column must clamp to the true inset top.
    _ = try await web.boundedEvaluateJavaScript("""
    document.querySelector('.output-toggle').click();
    window.webkit.messageHandlers.conversationHeight.postMessage(window.measureConversation());
    null;
    """)
    try await fixture.wait("Show less must collapse the reference output") {
      fixture.geometries.last.map {
        $0.contentSize.height < expanded.contentSize.height - 1000
      } ?? false
    }
    try await fixture.wait("A top-clamped anchor correction must preserve the reading top space") {
      fixture.geometries.last.map { abs($0.contentOffset.y - top) < 1 } ?? false
    }
    let beforeAppend = try #require(fixture.geometries.last)
    fixture.sink.yield(.saved(revision: 1, item: .text(
      id: "later", author: .tutor, text: OffscreenReadingHost.passages, failed: false
    )))
    try await fixture.wait("Appending below must leave the reader at the true top") {
      fixture.geometries.last.map {
        $0.contentSize.height > beforeAppend.contentSize.height + 1000
          && abs($0.contentOffset.y - top) < 1
      } ?? false
    }
    #expect(fixture.window.isVisible == false)
  }

  /// Regression for the intermittent growth test. A reader scroll queued on the main queue
  /// before the layout pass that applies our bottom request runs after that request lands but
  /// ahead of SwiftUI's queued re-application of the same target. Scrolling the clip view
  /// directly at that moment was undone in 10 of 10 runs; scrollNatively(to:) must wait first.
  @Test(.timeLimit(.minutes(1)))
  func scrollQueuedBeforeBottomFollowLandsIsKept() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    var navigation: Task<Void, any Error>?
    fixture.geometryChanged = { geometry in
      // The first long-content geometry, before the policy's bottom request is applied.
      guard navigation == nil, geometry.contentSize.height > 2000 else { return }
      navigation = Task { try await fixture.scrollNatively(to: 1000) }
    }
    try await fixture.open()
    try await fixture.wait("Reader must navigate right after bottom-follow lands") {
      fixture.geometries.contains { abs($0.contentOffset.y - 1000) < 1 }
    }
    try await #require(navigation).value
    // Bounded observation: let any update still in flight lay out before judging.
    for _ in 0..<20 {
      fixture.host.layoutSubtreeIfNeeded()
      try await Task.sleep(for: .milliseconds(10))
    }
    let index = try #require(fixture.geometries.lastIndex { abs($0.contentOffset.y - 1000) < 1 })
    let later = fixture.geometries[index...].map(\.contentOffset.y)
    #expect(fixture.geometries.last.map { abs($0.contentOffset.y - 1000) < 1 } == true,
            "Reader was moved after navigating: \(later)")
  }

  /// Upstream renders learner text plain with pre-wrap (LearnHarness `components/chat.tsx`,
  /// the `user-message` row): a Shift-Return newline stays a line break, and markdown or
  /// math syntax the learner typed stays as typed.
  @Test(.timeLimit(.minutes(1)))
  func learnerMessageKeepsLineBreaksAndIsNotMarkdown() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open(history: [
      .text(id: "mine", author: .learner,
            text: "line one\nline two\n\n**not bold** costs $5 and $6", failed: false),
      .text(id: "reply", author: .tutor, text: "soft\nbreak", failed: false),
    ])
    try await fixture.wait("Reader must exist") {
      !fixture.descendants(of: WKWebView.self).isEmpty
    }
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    var sections: [String] = []
    let deadline = ContinuousClock.now + .seconds(8)
    while sections.count < 2, ContinuousClock.now < deadline {
      sections = try await web.boundedEvaluateJavaScript(
        "[...document.querySelectorAll('section')].map((s) => s.innerText)"
      ) as? [String] ?? []
      try await Task.sleep(for: .milliseconds(10))
    }
    try #require(sections.count == 2)
    #expect(sections[0] == "line one\nline two\n\n**not bold** costs $5 and $6")
    let marked = try await web.boundedEvaluateJavaScript(
      "document.querySelector('section').querySelectorAll('strong, .katex, p').length"
    ) as? Int
    #expect(marked == 0)
    // Tutor prose is unchanged: still markdown, where a single newline is a soft break.
    #expect(sections[1] == "soft break")
    let authors = try await web.boundedEvaluateJavaScript(
      "[...document.querySelectorAll('section')].map(s => s.getAttribute('aria-label'))"
    ) as? [String]
    #expect(authors == ["Your message", "Tutor message"])
    #expect(fixture.window.isVisible == false)
  }

  /// Answered-card learner text renders as typed too (LearnHarness
  /// `components/answered-card.tsx`, `components/thinking-block.tsx`: pre-wrap, no markdown).
  @Test(.timeLimit(.minutes(1)))
  func answeredCardLearnerTextKeepsLineBreaksAndIsNotMarkdown() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open(history: [.question(
      id: QuestionID("q"), content: .recall(id: QuestionID("q"), text: "Explain", details: nil),
      answer: .recall(text: "answer one\nanswer **two**", thinking: "after one\nafter two",
                      readingThinking: "before one\nbefore $x$"),
      reveal: .recall(committedAnswer: "Committed")
    )])
    try await fixture.wait("Reader must exist") {
      !fixture.descendants(of: WKWebView.self).isEmpty
    }
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    var texts: [String] = []
    let deadline = ContinuousClock.now + .seconds(8)
    while texts.count < 3, ContinuousClock.now < deadline {
      texts = try await web.boundedEvaluateJavaScript(
        "[...document.querySelectorAll('.lesson-plain')].map((n) => n.innerText)"
      ) as? [String] ?? []
      try await Task.sleep(for: .milliseconds(10))
    }
    #expect(texts == [
      "before one\nbefore $x$",
      "“answer one\nanswer **two**”",
      "after one\nafter two"
    ])
    let marked = try await web.boundedEvaluateJavaScript(
      "[...document.querySelectorAll('.lesson-plain')].filter((n) => n.querySelector('strong, .katex, p')).length"
    ) as? Int
    #expect(marked == 0)
    #expect(fixture.window.isVisible == false)
  }

  /// An ask card's typed answer and Other answer render as typed inside curly quotes
  /// (LearnHarness `components/answered-card.tsx`); the tutor's option label stays markdown.
  @Test(.timeLimit(.minutes(1)))
  func answeredAskLearnerTextKeepsLineBreaksAndIsNotMarkdown() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open(history: [
      .question(
        id: QuestionID("typed"),
        content: .ask(id: QuestionID("typed"), text: "Say more", details: nil, choices: [],
                      multiSelect: false),
        answer: .ask(values: [], text: "typed one\ntyped **two**", other: nil, thinking: nil),
        reveal: Optional.none
      ),
      .question(
        id: QuestionID("other"),
        content: .ask(id: QuestionID("other"), text: "Pick",
                      details: nil, choices: [.init(value: "a", label: "**Alpha**")],
                      multiSelect: false),
        answer: .ask(values: [], text: nil, other: "other one\nother $x$", thinking: nil),
        reveal: Optional.none
      ),
    ])
    try await fixture.wait("Reader must exist") {
      !fixture.descendants(of: WKWebView.self).isEmpty
    }
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    var texts: [String] = []
    let deadline = ContinuousClock.now + .seconds(8)
    while texts.count < 2, ContinuousClock.now < deadline {
      texts = try await web.boundedEvaluateJavaScript(
        "[...document.querySelectorAll('.lesson-plain')].map((n) => n.innerText)"
      ) as? [String] ?? []
      try await Task.sleep(for: .milliseconds(10))
    }
    // Curly quotes keep the learner's words (`answered-card.tsx` 149–163).
    #expect(texts == ["“typed one\ntyped **two**”", "“other one\nother $x$”"])
    let marked = try await web.boundedEvaluateJavaScript(
      "[...document.querySelectorAll('.lesson-plain')].filter((n) => n.querySelector('strong, .katex, p')).length"
    ) as? Int
    #expect(marked == 0)
    let optionBold = try await web.boundedEvaluateJavaScript(
      "[...document.querySelectorAll('.option-content strong')].map((n) => n.textContent).join('|')"
    ) as? String
    #expect(optionBold == "Alpha")
    #expect(fixture.window.isVisible == false)
  }

  @Test(.timeLimit(.minutes(1)))
  func productionReaderLaysOutWithoutAVisibleWindow() async throws {
    let fixture = OffscreenReadingHost()
    defer { fixture.close() }
    try await fixture.open()
    try await fixture.wait("Production reader must publish long-content geometry") {
      fixture.geometries.last.map { $0.contentSize.height > 2000 } ?? false
    }
    let web = try #require(fixture.descendants(of: WKWebView.self).first)
    let content = try await web.boundedEvaluateJavaScript("document.body.innerText") as? String
    #expect(content?.contains("Passage 32") == true)
    #expect(fixture.window.isVisible == false)
    let geometry = try #require(fixture.geometries.last)
    #expect(geometry.containerSize.height > 500)
  }
}
