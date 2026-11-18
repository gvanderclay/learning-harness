import Connection
import Questions
import SwiftUI

/// One lesson's full page: its Start/Carry On button, what it teaches, what good looks like,
/// its lab, what it builds on and where its material comes from.
public struct CourseLessonView: View {
  @State private var pagePosition = ScrollPosition()
  @Bindable private var model: CoursesModel
  private let courseID: CourseID
  private let lessonID: String
  private let openLesson: (String) -> Void
  private let startLesson: (String, String) -> Void
  private let takeAgain: (String, SessionID) -> Void
  private let back: () -> Void
  @State private var action: Task<Void, Never>?
  @State private var confirmFinish = false
  @State private var confirmTakeAgain = false
  @State private var loadingShown = false
  /// Which outcomes' counted answers are open. Closed on arrival; the page stays quiet.
  @State private var expandedOutcomes: Set<Int>
  @State private var showsUnattributed = false
  private let delayLoading: @MainActor (Duration) async throws -> Void

  public init(model: CoursesModel, courseID: CourseID, lessonID: String,
              openLesson: @escaping (String) -> Void,
              startLesson: @escaping (String, String) -> Void = { _, _ in },
              takeAgain: @escaping (String, SessionID) -> Void = { _, _ in },
              back: @escaping () -> Void) {
    self.init(model: model, courseID: courseID, lessonID: lessonID, openLesson: openLesson,
              startLesson: startLesson, takeAgain: takeAgain, back: back,
              delayLoading: { try await Task.sleep(for: $0) })
  }

  init(model: CoursesModel, courseID: CourseID, lessonID: String,
       openLesson: @escaping (String) -> Void,
       startLesson: @escaping (String, String) -> Void = { _, _ in },
       takeAgain: @escaping (String, SessionID) -> Void = { _, _ in },
       back: @escaping () -> Void,
       initiallyExpandedOutcomes: Set<Int> = [],
       delayLoading: @escaping @MainActor (Duration) async throws -> Void) {
    self.model = model
    self.courseID = courseID
    self.lessonID = lessonID
    self.openLesson = openLesson
    self.startLesson = startLesson
    self.takeAgain = takeAgain
    self.back = back
    _expandedOutcomes = State(initialValue: initiallyExpandedOutcomes)
    self.delayLoading = delayLoading
  }

  public var body: some View {
    let read = attemptRead
    return ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        if let error = model.detailError {
          errorView(error)
        }
        if let detail = model.detail(for: route) {
          content(detail)
        }
      }
      .frame(maxWidth: 980, alignment: .leading)
      .padding(.horizontal, 28)
      .padding(.vertical, 32)
      .frame(maxWidth: .infinity, alignment: .top)
      .pageEdgeNavigation { pagePosition.scrollTo(edge: .bottom) }
    }
    .scrollPosition($pagePosition)
    .background(Color(nsColor: .textBackgroundColor))
    .overlay(alignment: .top) { progress }
    .toolbar {
      ToolbarItem(placement: .navigation) {
        Button("Course", systemImage: "chevron.left", action: back)
          .help("Back to the course")
      }
    }
    .task(id: route) { await model.loadLesson(course: courseID, lesson: lessonID) }
    // Key reads to the actual session. A progress standing can differ from the dated result,
    // and a claim or a lesson without an attempt has no evidence request to make.
    .task(id: read) {
      // Capture the observed key. An older nil-key task must not read a newly loaded session
      // and steal its fetch before SwiftUI cancels that task.
      switch read {
      case .formative(let session):
        await model.loadEvidence(course: courseID, lesson: lessonID, session: session)
      case .sealed(let session):
        if model.result(for: session) == nil {
          await model.loadResult(course: courseID, lesson: lessonID, session: session)
        }
      case nil: break
      }
    }
    .task(id: model.detailLoading) {
      loadingShown = false
      guard model.detailLoading else { return }
      try? await delayLoading(.milliseconds(500))
      if !Task.isCancelled { loadingShown = true }
    }
    .onDisappear { action?.cancel() }
  }

  private var route: CourseLessonRoute { .init(course: courseID, lesson: lessonID) }

  private enum AttemptRead: Equatable {
    case formative(SessionID)
    case sealed(SessionID)
  }

  private var attemptRead: AttemptRead? {
    guard let detail = model.detail(for: route), detail.progressAvailable else { return nil }
    if let session = detail.currentResultSession { return .sealed(session) }
    if let session = detail.activeSession { return .formative(session) }
    return nil
  }

  private var attemptActionDisabled: Bool {
    model.isMutating || model.detailLoading || model.detailError != nil
  }

  private var progress: some View {
    Group {
      if model.detailLoading && loadingShown {
        ProgressView("Loading lesson…")
          .controlSize(.small)
          .frame(maxWidth: 980, alignment: .leading)
          .padding(.horizontal, 28)
          .padding(.top, 8)
          .frame(maxWidth: .infinity)
          .allowsHitTesting(false)
      }
    }
  }

  private func errorView(_ error: String) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      Label(error, systemImage: "exclamationmark.triangle")
        .foregroundStyle(.red)
        .textSelection(.enabled)
      Button("Retry") {
        action = Task { await model.loadLesson(course: courseID, lesson: lessonID) }
      }
    }
    .padding(.bottom, 28)
  }

  private func content(_ detail: CourseLessonDetail) -> some View {
    LazyVStack(alignment: .leading, spacing: 28) {
      if let failed = detail.failedCheck {
        Label("Failed the check: \(failed)", systemImage: "exclamationmark.triangle")
          .foregroundStyle(.red)
          .textSelection(.enabled)
      }
      VStack(alignment: .leading, spacing: 6) {
        Text("Lesson \(detail.number)")
          .font(.system(size: 13))
          .foregroundStyle(.secondary)
        CourseAttributedText(value: detail.title, font: .system(size: 26, weight: .semibold))
      }
      section("Goal") {
        CourseAttributedText(value: detail.goal)
      }
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(detail.milestone.name)
        if detail.milestone.origin == .builder { CourseBuilderMark() }
        Text("·").foregroundStyle(.secondary)
        Text(detail.part.name)
      }
      .font(.system(size: 15))
      .foregroundStyle(.secondary)
      actions(detail)
      if let result = model.result(for: detail.currentResultSession ?? detail.activeSession) {
        resultSection(result)
      } else if detail.action == .takeAgain && detail.progressAvailable {
        resultReadSection(detail)
        outcomes(detail)
      } else {
        outcomes(detail)
      }
      // Older sealed results stay readable even when this build has no current result: a
      // rebuilt lesson can show not-started while its dated history is still there.
      pastAttempts(detail)
      goodPerformance(detail)
      lab(detail)
      buildsOn(detail)
      if !detail.references.isEmpty { references(detail.references) }
      if let moved = detail.moved { movedNotice(moved) }
    }
  }

  private func outcomes(_ detail: CourseLessonDetail) -> some View {
    let builder = !detail.outcomes.isEmpty
      && detail.outcomes.allSatisfy { $0.origin == .builder }
    let read: CourseEvidenceRead? = switch (detail.progressAvailable, detail.action) {
    case (true, .start): .absent
    case (true, .carryOn): model.evidence(for: route, session: detail.activeSession)
    default: nil
    }
    let evidence = joinedEvidence(read, detail)
    return section("Outcomes", builder: builder) {
      if detail.outcomes.isEmpty {
        Text("No outcomes.").foregroundStyle(.secondary)
      } else {
        VStack(alignment: .leading, spacing: 16) {
          evidenceStatus(read, detail)
          ForEach(Array(detail.outcomes.enumerated()), id: \.offset) { index, outcome in
            HStack(alignment: .firstTextBaseline, spacing: 8) {
              Text("•").foregroundStyle(.secondary)
              VStack(alignment: .leading, spacing: 6) {
                CourseAttributedText(value: outcome, marksOrigin: !builder)
                if let evidence,
                   let row = evidence.outcomes.first(where: { $0.outcome == index + 1 }) {
                  CourseOutcomeEvidenceRow(
                    outcome: row, passMark: evidence.passMark,
                    isExpanded: expansion(index + 1)
                  )
                }
              }
            }
          }
          if let evidence, !evidence.unattributed.isEmpty {
            unattributedEvidence(evidence.unattributed)
          }
        }
      }
    }
  }

  /// The evidence that belongs beside the lesson on screen. A protected read is only joined when
  /// its saved outcomes are exactly this lesson's outcome texts and numbers; nothing is joined
  /// by display position or guessed text.
  private func joinedEvidence(
    _ read: CourseEvidenceRead?, _ detail: CourseLessonDetail
  ) -> CourseEvidence? {
    guard case .loaded(let evidence) = read,
          CourseEvidenceText.joins(evidence, detail) else { return nil }
    return evidence
  }

  @ViewBuilder
  private func evidenceStatus(
    _ read: CourseEvidenceRead?, _ detail: CourseLessonDetail
  ) -> some View {
    if let read {
      switch read {
      case .absent:
        evidenceNote(detail.action == .start
          ? CourseEvidenceText.absent : "Saved evidence for this attempt is unavailable.")
      case .failed(let message):
        VStack(alignment: .leading, spacing: 8) {
          Label(message, systemImage: "exclamationmark.triangle")
            .foregroundStyle(.red)
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
          Button("Retry") {
            action = Task {
              await model.loadEvidence(
                course: courseID, lesson: lessonID, session: detail.activeSession
              )
            }
          }
        }
        .font(.system(size: 14))
      case .loaded(let evidence):
        if evidence.status == .unscoredLegacy {
          evidenceNote(CourseEvidenceText.legacy)
        } else if !CourseEvidenceText.joins(evidence, detail) {
          evidenceNote(CourseEvidenceText.mismatch)
        } else {
          evidenceNote(CourseEvidenceText.formative)
        }
      }
    }
  }

  private func evidenceNote(_ text: String) -> some View {
    Text(text)
      .font(.system(size: 14))
      .foregroundStyle(.secondary)
      .fixedSize(horizontal: false, vertical: true)
      .textSelection(.enabled)
  }

  private func expansion(_ outcome: Int) -> Binding<Bool> {
    Binding(
      get: { expandedOutcomes.contains(outcome) },
      set: { expanded in
        if expanded {
          expandedOutcomes.insert(outcome)
        } else {
          expandedOutcomes.remove(outcome)
        }
      }
    )
  }

  /// Answers the protected read could not tie to one of this lesson's outcomes, with their
  /// high-level reasons only.
  private func unattributedEvidence(_ rows: [CourseEvidenceExcluded]) -> some View {
    let label = CourseEvidenceText.unattributedLabel(rows.count)
    return DisclosureGroup(isExpanded: $showsUnattributed) {
      LazyVStack(alignment: .leading, spacing: 6) {
        ForEach(rows) { row in
          Text(CourseEvidenceText.excludedLine(row))
            .font(.system(size: 14))
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
        }
      }
      .padding(.top, 8)
    } label: {
      Button { showsUnattributed.toggle() } label: {
        Text(label)
          .font(.system(size: 14))
          .foregroundStyle(.secondary)
          .frame(maxWidth: .infinity, alignment: .leading)
          .contentShape(.rect)
      }
      .buttonStyle(DisclosureLabelButtonStyle())
      .focusable(false)
      .accessibilityHidden(true)
    }
    .accessibilityLabel(label)
  }

  private func actions(_ detail: CourseLessonDetail) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      if !detail.progressAvailable {
        evidenceNote(CourseText.progressUnavailable)
      } else if detail.state != .notStarted || detail.claimAvailable {
        CourseLessonStatusMark(state: detail.state)
          .font(.system(size: 14))
      } else {
        evidenceNote(CourseText.claimsUnavailable)
      }
      if detail.progressAvailable, let note = CourseText.standingNote(detail) {
        evidenceNote(note)
      }
      if detail.progressAvailable { availableActions(detail) }
      if let message = model.claimFailure {
        Label(message, systemImage: "exclamationmark.triangle")
          .font(.system(size: 14))
          .foregroundStyle(.red)
          .fixedSize(horizontal: false, vertical: true)
          .textSelection(.enabled)
      }
      // A conflict can reload the page into another state. Keep its plain message beside the
      // lesson whatever the reload found, rather than letting the failure become a silent no-op.
      if let failure = model.finishFailure {
        finishFailureView(failure, detail)
      }
      if let failure = model.retakeFailure {
        retakeFailureView(failure, detail)
      }
    }
  }

  @ViewBuilder
  private func availableActions(_ detail: CourseLessonDetail) -> some View {
    if detail.action == .takeAgain {
      terminalActions(detail)
    } else if model.result(for: detail.activeSession) != nil {
      VStack(alignment: .leading, spacing: 8) {
        Button(CourseAttemptText.reloadLesson) {
          action = Task { await model.loadLesson(course: courseID, lesson: lessonID) }
        }
        .buttonStyle(.bordered)
        .help("Read the lesson's current finished state.")
        Text("This attempt is finished, but the lesson page has not caught up yet.")
          .font(.system(size: 14))
          .foregroundStyle(.secondary)
      }
    } else if detail.action == .carryOn {
      liveActions(detail)
    } else {
      startButton(detail)
      if detail.claimAvailable || detail.state == .claimed {
        claimAction(detail)
      }
    }
  }

  private func startButton(_ detail: CourseLessonDetail) -> some View {
    CourseStartButton(
      attemptAction: detail.action, busy: attemptActionDisabled,
      failure: model.startFailure.flatMap { $0.lesson == detail.id ? $0 : nil }
    ) { startLesson(detail.id, detail.courseVersion) }
  }

  private func claimAction(_ detail: CourseLessonDetail) -> some View {
    let marked = detail.state == .claimed
    return VStack(alignment: .leading, spacing: 6) {
      if detail.claimAvailable {
        Button {
          action = Task { await model.setAlreadyKnown(!marked, for: detail, course: courseID) }
        } label: {
          HStack(spacing: 6) {
            if model.changingClaim { ProgressView().controlSize(.small) }
            Text(marked ? CourseText.undoClaimLabel : CourseText.claimLabel)
          }
        }
        .buttonStyle(.bordered)
        .disabled(attemptActionDisabled)
      }
      evidenceNote(marked ? CourseText.claimedNote : CourseText.claimHint)
    }
    .padding(.top, 4)
  }

  private func liveActions(_ detail: CourseLessonDetail) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 12) {
      startButton(detail)
      if detail.activeSession != nil, detail.revision != nil {
        finishButton(detail)
      }
    }
  }

  private func finishButton(_ detail: CourseLessonDetail) -> some View {
    Button { confirmFinish = true } label: {
      HStack(spacing: 6) {
        if model.isFinishing { ProgressView().controlSize(.small) }
        Text(CourseAttemptText.finishButton(busy: model.isFinishing))
      }
    }
    .buttonStyle(.bordered)
    .disabled(attemptActionDisabled)
    .help("Finish this attempt and save its result. You can take it again later.")
    .alert(CourseAttemptText.finishTitle, isPresented: $confirmFinish) {
      Button("Cancel", role: .cancel) {}
      Button("Finish Lesson") {
        guard let session = detail.activeSession, let revision = detail.revision else { return }
        action = Task {
          await model.finish(
            detail.id, course: courseID, session: session, expectedRevision: revision
          )
        }
      }
    } message: {
      Text(CourseAttemptText.finishConfirmation)
    }
  }

  private func terminalActions(_ detail: CourseLessonDetail) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      if let session = detail.currentResultSession {
        Button { confirmTakeAgain = true } label: {
          HStack(spacing: 6) {
            if model.isRetaking { ProgressView().controlSize(.small) }
            Text(CourseAttemptText.takeAgainButton(busy: model.isRetaking))
          }
        }
        .buttonStyle(.bordered)
        .controlSize(.large)
        .disabled(attemptActionDisabled)
        .help("Start a new attempt. This finished result stays saved.")
        .alert(CourseAttemptText.takeAgainTitle, isPresented: $confirmTakeAgain) {
          Button("Cancel", role: .cancel) {}
          Button("Take Again") { takeAgain(detail.id, session) }
        } message: {
          Text(CourseAttemptText.takeAgainConfirmation)
        }
      } else {
        Text("This lesson is finished. Its saved attempt is not available from this backend.")
          .font(.system(size: 14))
          .foregroundStyle(.secondary)
      }
    }
  }

  @ViewBuilder
  private func finishFailureView(
    _ failure: CourseFinishFailure, _ detail: CourseLessonDetail
  ) -> some View {
    if failure.lesson == detail.id {
      VStack(alignment: .leading, spacing: 8) {
        Label(failure.message, systemImage: "exclamationmark.triangle")
          .foregroundStyle(.red)
          .fixedSize(horizontal: false, vertical: true)
          .textSelection(.enabled)
        switch failure.recovery {
        case .retry:
          Button("Retry") { action = Task { await model.retryFinish() } }
        case .reloadLesson:
          Button(CourseAttemptText.reloadLesson) {
            action = Task { await model.loadLesson(course: courseID, lesson: lessonID) }
          }
        case .dismiss:
          Button("Dismiss") { model.dismissFinishFailure() }
        }
      }
      .font(.system(size: 14))
    }
  }

  @ViewBuilder
  private func retakeFailureView(
    _ failure: CourseRetakeFailure, _ detail: CourseLessonDetail
  ) -> some View {
    if failure.lesson == detail.id {
      VStack(alignment: .leading, spacing: 8) {
        Label(failure.message, systemImage: "exclamationmark.triangle")
          .foregroundStyle(.red)
          .fixedSize(horizontal: false, vertical: true)
          .textSelection(.enabled)
        switch failure.recovery {
        case .retry:
          if let session = detail.currentResultSession {
            Button("Retry") { takeAgain(detail.id, session) }
              .disabled(attemptActionDisabled)
          }
        case .reloadLesson:
          Button(CourseAttemptText.reloadLesson) {
            action = Task { await model.loadLesson(course: courseID, lesson: lessonID) }
          }
        case .dismiss:
          Button("Dismiss") { model.dismissRetakeFailure() }
        }
      }
      .font(.system(size: 14))
    }
  }

  private func resultSection(_ result: CourseAttemptResult) -> some View {
    section(CourseAttemptText.resultTitle) {
      CourseAttemptResultView(result: result)
    }
  }

  private func resultReadSection(_ detail: CourseLessonDetail) -> some View {
    section(CourseAttemptText.resultTitle) {
      VStack(alignment: .leading, spacing: 24) {
        VStack(alignment: .leading, spacing: 8) {
          if let session = detail.currentResultSession {
            if let error = model.resultError(session) {
              Label(error, systemImage: "exclamationmark.triangle")
                .foregroundStyle(.red)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
              Button(CourseAttemptText.retryResult) {
                action = Task {
                  await model.loadResult(course: courseID, lesson: lessonID, session: session)
                }
              }
            } else {
              ProgressView()
                .controlSize(.small)
            }
          } else {
            Text(
              "This lesson is finished, but its saved attempt is not available from this backend."
            )
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
          }
        }
        .font(.system(size: 14))
      }
    }
  }

  @ViewBuilder
  private func pastAttempts(_ detail: CourseLessonDetail) -> some View {
    let current = detail.currentResultSession ?? model.result(for: detail.activeSession)?.session
    let rows = detail.results.filter { $0.session != current }
    if !rows.isEmpty {
      VStack(alignment: .leading, spacing: 10) {
        Text(CourseAttemptText.pastAttemptsLabel(rows.count))
          .font(.system(size: 15, weight: .semibold))
        ForEach(rows) { summary in
          CoursePastAttemptView(
            model: model, courseID: courseID, lessonID: lessonID, summary: summary
          )
        }
      }
    }
  }

  private func goodPerformance(_ detail: CourseLessonDetail) -> some View {
    section("What good looks like") {
      if let good = detail.goodPerformance {
        VStack(alignment: .leading, spacing: 4) {
          Text(good.text).textSelection(.enabled)
          if !good.sentence.isEmpty {
            Text("Applies: “\(good.sentence)”")
              .font(.system(size: 14))
              .foregroundStyle(.secondary)
              .textSelection(.enabled)
          }
        }
      } else {
        Text("The builder wrote no line for this lesson.")
          .foregroundStyle(.secondary)
      }
    }
  }

  private func lab(_ detail: CourseLessonDetail) -> some View {
    section("Lab", builder: labIsBuildersOwn(detail.lab)) {
      switch detail.lab {
      case .lab(let lab):
        VStack(alignment: .leading, spacing: 8) {
          labelled("Build", lab.build)
          labelled("Measure", lab.measure)
          showsList(lab, detail)
          labelled("From", lab.from)
          if let continues = lab.continues {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
              Text("Continues").font(.system(size: 14)).foregroundStyle(.secondary)
              CourseLessonLinkButton(link: continues) { openLesson(continues.lesson) }
            }
          }
        }
      case .none(let reason):
        Text("No lab: \(reason)")
          .foregroundStyle(.secondary)
          .textSelection(.enabled)
      }
    }
  }

  private func buildsOn(_ detail: CourseLessonDetail) -> some View {
    section("Builds on") {
      if detail.buildsOn.isEmpty {
        Text("Nothing earlier.").foregroundStyle(.secondary)
      } else {
        VStack(alignment: .leading, spacing: 6) {
          ForEach(detail.buildsOn, id: \.lesson) { link in
            CourseLessonLinkButton(link: link) { openLesson(link.lesson) }
          }
        }
      }
    }
  }

  private func references(_ references: [String]) -> some View {
    section("References") {
      VStack(alignment: .leading, spacing: 4) {
        ForEach(references, id: \.self) { reference in
          Text(reference)
            .font(.system(size: 14))
            .foregroundStyle(.secondary)
            .textSelection(.enabled)
        }
      }
    }
  }

  private func movedNotice(_ moved: CourseLessonMoved) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text("Moved after \(CourseText.lessonLabel(moved.after, in: model.page))")
        .font(.system(size: 14, weight: .medium))
      Text(moved.reason)
        .foregroundStyle(.secondary)
        .textSelection(.enabled)
    }
  }

  private func section<Content: View>(_ title: String, builder: Bool = false,
                                      @ViewBuilder content: () -> Content) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(title).font(.headline)
        if builder { CourseBuilderMark() }
      }
      content()
    }
  }

  private func labelled(_ label: String, _ text: String) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(label)
        .font(.system(size: 14))
        .foregroundStyle(.secondary)
      Text(text).textSelection(.enabled)
    }
  }

  private func labIsBuildersOwn(_ lab: CourseLab) -> Bool {
    if case .lab(let description) = lab { return description.origin == .builder }
    return false
  }

  private func showsList(_ lab: CourseLabDescription,
                         _ detail: CourseLessonDetail) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text("Shows")
        .font(.system(size: 14))
        .foregroundStyle(.secondary)
      ForEach(Array(lab.shows.enumerated()), id: \.offset) { _, index in
        Text(outcomeText(index, detail)).textSelection(.enabled)
      }
    }
  }

  private func outcomeText(_ index: Int, _ detail: CourseLessonDetail) -> String {
    detail.outcomes.indices.contains(index - 1)
      ? detail.outcomes[index - 1].text
      : "Outcome \(index)"
  }
}

/// A lesson reference that opens that lesson's details. Underlined text, not a web-blue link.
struct CourseLessonLinkButton: View {
  let link: CourseLessonLink
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      Text("\(link.number) \(link.title)")
        .underline()
        .multilineTextAlignment(.leading)
    }
    .buttonStyle(.plain)
    .help("Open lesson details")
  }
}

/// One older sealed attempt, opened on demand. It uses its own saved outcome texts and result,
/// never the current lesson's outcomes, and a past row never offers Take Again: only the exact
/// top-level terminal attempt can start a successor.
private struct CoursePastAttemptView: View {
  @Bindable var model: CoursesModel
  let courseID: CourseID
  let lessonID: String
  let summary: CourseAttemptSummary
  @State private var expanded = false

  var body: some View {
    DisclosureGroup(isExpanded: $expanded) {
      Group {
        if let result = model.result(for: summary.session) {
          CourseAttemptResultView(result: result, showsHeading: false, showsNote: false)
        } else if let error = model.resultError(summary.session) {
          VStack(alignment: .leading, spacing: 8) {
            Label(error, systemImage: "exclamationmark.triangle")
              .foregroundStyle(.red)
              .fixedSize(horizontal: false, vertical: true)
              .textSelection(.enabled)
            Button(CourseAttemptText.retryResult) {
              Task {
                await model.loadResult(
                  course: courseID, lesson: lessonID, session: summary.session
                )
              }
            }
          }
          .font(.system(size: 14))
        } else {
          ProgressView().controlSize(.small)
        }
      }
      .padding(.top, 8)
    } label: {
      Button { expanded.toggle() } label: {
        Text(CourseAttemptText.summaryLabel(summary))
          .font(.system(size: 14))
          .foregroundStyle(.secondary)
          .frame(maxWidth: .infinity, alignment: .leading)
          .contentShape(.rect)
      }
      .buttonStyle(DisclosureLabelButtonStyle())
      .focusable(false)
      .accessibilityHidden(true)
    }
    .accessibilityLabel(CourseAttemptText.summaryLabel(summary))
    // The read belongs to the expanded row, so collapsing or leaving cancels it.
    .task(id: expanded) {
      guard expanded, model.result(for: summary.session) == nil,
            !model.isLoadingResult(summary.session) else { return }
      await model.loadResult(course: courseID, lesson: lessonID, session: summary.session)
    }
  }
}
