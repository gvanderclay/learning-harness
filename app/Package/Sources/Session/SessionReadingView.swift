import Questions
import ShortcutKit
import SwiftUI

struct SessionReadingView: View {
  @Bindable var model: SessionModel
  var review: ReviewBankModel?
  var shortcuts: ShortcutStore = .shared
  @State private var reviewAction: Task<Void, Never>?
  // Non-observable policy state: scrolling does not re-project the transcript every frame.
  @State private var scroll = ReadingScrollState()
  @State private var position = ScrollPosition()
  @State private var bridge = ReadingScrollBridge()
  @State private var topInset: CGFloat = 0
  @State private var trace = ReadingScrollTrace()
  @State private var showingJump = false
  @State private var displayedCard: QuestionCard?

  var body: some View {
    let reading = SessionReadingContent(entries: model.entries, progress: model.progress,
                                        progressMessage: model.progressMessage,
                                        position: model.learningPosition,
                                        expandedDisclosures: model.expandedDisclosures,
                                        allowReview: review != nil,
                                        outsideLessonMaterial: model.courseLesson != nil)
    let card = displayedCard ?? reading.pending
    let handoff = card.flatMap { $0.result == nil ? nil : "saved:" + $0.id.value }
    ScrollView {
      VStack(alignment: .leading, spacing: 28) {
        ConversationDocument(
          sections: reading.sections, shortcuts: shortcuts,
          handoffSection: handoff,
          handoffReady: { id in
            guard id == handoff else { return }
            displayedCard = reading.pending
          },
          reviewLater: { question in
            guard let session = model.sessionID, let review else { return }
            reviewAction = Task { await review.enroll(session: session, question: question) }
          },
          layoutChanged: { layout in
            traceState("document height=\(layout.height) anchors=\(layout.anchors.count)")
            apply(scroll.documentChanged(layout))
          }
        ) { id, expanded in
          model.setDisclosure(id, expanded: expanded)
        }
        if let card {
          let session = model.sessionID
          QuestionCardView(card: card, retainsAnsweredControls: true,
                           shortcuts: shortcuts) { submission in
            do {
              try await model.answer(card, draft: submission)
            } catch is CancellationError {
            } catch {
              guard !Task.isCancelled, model.sessionID == session else { return }
              if model.error == nil {
                model.error = "The answer could not be sent. Your draft is kept."
              }
            }
          }
          .disabled(!model.canAnswer || card.result != nil)
          // Scope readiness and arrival state to this question, including sibling-card swaps.
          .id(card.id)
        }
      }
      .pageEdgeNavigation { apply(scroll.jumpToLatest()) }
      .frame(maxWidth: 980, alignment: .leading)
      .background(alignment: .topLeading) {
        ReadingScrollBridgeAnchor(bridge: bridge).frame(width: 0, height: 0)
      }
      .padding(.horizontal, 28)
      .padding(.vertical, ReadingScrollState.readingPadding)
      .frame(maxWidth: .infinity)
    }
    .clipped()
    .onDisappear { reviewAction?.cancel() }
    .onChange(of: reading.pending?.id, initial: true) { _, _ in
      // Keep the outgoing card until the document's accepted, fonts-ready measurement.
      if displayedCard?.result == nil { displayedCard = reading.pending }
    }
    .task(id: handoff) {
      guard handoff != nil else { return }
      do { try await Task.sleep(for: .seconds(2)) } catch { return }
      guard !Task.isCancelled else { return }
      // Failed rendering must not strand disabled controls or block the next question.
      displayedCard = SessionReadingContent.firstPending(in: model.entries)
    }
    .onChange(of: reading.sections) { previous, next in
      // Disclosure expansion is layout, not newer content. Native pending cards count too.
      guard previous.map(\.id) != next.map(\.id)
        || previous.map(\.blocks) != next.map(\.blocks) else { return }
      scroll.contentArrived()
      updateJump()
    }
    .onChange(of: reading.pending?.id) { previous, next in
      guard let next, previous != next else { return }
      scroll.contentArrived()
      updateJump()
    }
    .onChange(of: model.isRunning) { _, _ in updateJump() }
    .overlay(alignment: .bottom) {
      JumpToLatestView(visible: showingJump) { apply(scroll.jumpToLatest()) }
        .padding(.bottom, 4)
    }
    .scrollPosition($position)
    .scrollEdgeEffectStyle(.hard, for: .top)
    .defaultScrollAnchor(.top, for: .alignment)
    .onScrollGeometryChange(for: ScrollGeometry.self, of: { $0 }) { _, geometry in
      topInset = geometry.contentInsets.top
      traceState(
        "geometry incoming=\(measure(geometry)) rawOffset=\(geometry.contentOffset) "
          + "rawInsets=\(geometry.contentInsets) rawContent=\(geometry.contentSize) "
          + "rawContainer=\(geometry.containerSize) rawBounds=\(geometry.bounds) "
          + "rawVisible=\(geometry.visibleRect)"
      )
      apply(scroll.observe(measure(geometry)))
      if scroll.expectsLateShrinkClamp {
        // Scopes the exemption to this layout turn; it restores nothing and moves nothing.
        let policy = scroll
        DispatchQueue.main.async { policy.layoutTurnEnded() }
      }
    }
    .onScrollPhaseChange { _, phase, context in
      traceState("phase=\(phase) incoming=\(measure(context.geometry))")
      let active = phase == .tracking || phase == .interacting || phase == .decelerating
      apply(scroll.interactionChanged(active, geometry: measure(context.geometry)))
    }
    .onChange(of: position) { _, _ in
      traceState("position changed")
    }
    #if DEBUG
    .overlay(alignment: .topLeading) {
      ReadingAutomationControls { step in
        guard let y = step.target(scroll.geometry, topInset: topInset) else { return }
        traceState("automation \(step.rawValue) y=\(y)")
        // A reader-style move, not a policy destination: the policy observes it as navigation.
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) { position.scrollTo(y: y + topInset) }
      }
    }
    #endif
    .overlay {
      if let hint = Self.emptySessionHint(model) {
        ContentUnavailableView(
          "Start the conversation",
          systemImage: "text.book.closed", description: Text(hint)
        )
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
        .padding(.horizontal, 28)
      }
    }
  }

  /// Empty idle sessions need an invitation; connection, tutor work and recovery
  /// already explain themselves in the composer and must not get a second status.
  static func emptySessionHint(_ model: SessionModel) -> String? {
    guard model.sessionID != nil, model.isConnected, model.entries.isEmpty, model.progress.isEmpty,
          !model.isRunning, !model.hasPendingCommand, model.error == nil,
          model.recovery == .none else { return nil }
    return "Send a message to begin. The tutor will ask one question at a time."
  }

  private func measure(_ geometry: ScrollGeometry) -> ReadingScrollState.Geometry {
    ReadingScrollGeometry.measure(geometry)
  }

  private func traceState(_ event: @autoclosure () -> String) {
    trace.record(
      "\(event()) following=\(scroll.following) interacting=\(scroll.interacting) "
        + "geometry=\(String(describing: scroll.geometry)) "
        + "user=\(position.isPositionedByUser) edge=\(String(describing: position.edge)) "
        + "point=\(String(describing: position.point))"
    )
  }

  private func updateJump() {
    showingJump = scroll.offersJump(isRunning: model.isRunning)
  }

  private func apply(_ destination: ReadingScrollState.Destination?) {
    defer { updateJump() }
    traceState("decision=\(String(describing: destination))")
    guard let destination else {
      if !scroll.hasPendingDestination {
        // Our policy owns following. Release SwiftUI's persistent edge/point after
        // acknowledgment or cancellation, so it cannot independently chase growth.
        position.isPositionedByUser = true
      }
      return
    }
    let target: Double? = switch destination {
    case .bottom: scroll.geometry?.maximum
    case .offset(let y): y
    }
    guard let target else { return }
    // Native and immediate, so a reader's move after this cannot be undone by a target SwiftUI
    // queued earlier. One-shot: nothing persists to chase later growth.
    // Only a bottom correction is checked against the geometry it was decided on; an anchor
    // correction keeps a passage in place after growth and may land on a moved reader.
    let decidedAt = destination == .bottom ? scroll.geometry?.offset : nil
    switch bridge.scroll(to: target, decidedAt: decidedAt) {
    case .applied:
      scroll.correctionApplied(at: target)
      traceState("request applied natively")
      return
    case .superseded(let offset):
      let retry = scroll.correctionSuperseded(nativeOffset: offset)
      if let retry {
        traceState("request rebased on own native correction at \(offset)")
        apply(retry)
        return
      }
      traceState("request superseded by a native move to \(offset)")
      if !scroll.hasPendingDestination { position.isPositionedByUser = true }
      return
    case .unavailable: break
    }
    // Before the native view is known. The policy uses visible-rect coordinates;
    // ScrollPosition.y is inset-relative. No animated chase while streaming.
    var transaction = Transaction()
    transaction.disablesAnimations = true
    withTransaction(transaction) { position.scrollTo(y: target + topInset) }
    traceState("request applied")
  }
}
