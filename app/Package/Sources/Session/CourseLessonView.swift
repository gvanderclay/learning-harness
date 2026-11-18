import Connection
import SwiftUI

/// One lesson's full page: its Start/Carry On button, what it teaches, what good looks like,
/// its lab, what it builds on and where its material comes from.
public struct CourseLessonView: View {
  @Bindable private var model: CoursesModel
  private let courseID: CourseID
  private let lessonID: String
  private let openLesson: (String) -> Void
  private let startLesson: (String) -> Void
  private let back: () -> Void
  @State private var action: Task<Void, Never>?
  @State private var loadingShown = false
  /// Which outcomes' counted answers are open. Closed on arrival; the page stays quiet.
  @State private var expandedOutcomes: Set<Int>
  @State private var showsUnattributed = false
  private let delayLoading: @MainActor (Duration) async throws -> Void

  public init(model: CoursesModel, courseID: CourseID, lessonID: String,
              openLesson: @escaping (String) -> Void,
              startLesson: @escaping (String) -> Void = { _ in },
              back: @escaping () -> Void) {
    self.init(model: model, courseID: courseID, lessonID: lessonID, openLesson: openLesson,
              startLesson: startLesson, back: back,
              delayLoading: { try await Task.sleep(for: $0) })
  }

  init(model: CoursesModel, courseID: CourseID, lessonID: String,
       openLesson: @escaping (String) -> Void,
       startLesson: @escaping (String) -> Void = { _ in },
       back: @escaping () -> Void,
       initiallyExpandedOutcomes: Set<Int> = [],
       delayLoading: @escaping @MainActor (Duration) async throws -> Void) {
    self.model = model
    self.courseID = courseID
    self.lessonID = lessonID
    self.openLesson = openLesson
    self.startLesson = startLesson
    self.back = back
    _expandedOutcomes = State(initialValue: initiallyExpandedOutcomes)
    self.delayLoading = delayLoading
  }

  public var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        if let error = model.detailError {
          errorView(error)
        }
        if let detail = model.detail, detail.id == lessonID {
          content(detail)
        }
      }
      .frame(maxWidth: 980, alignment: .leading)
      .padding(.horizontal, 28)
      .padding(.vertical, 32)
      .frame(maxWidth: .infinity, alignment: .top)
    }
    .background(Color(nsColor: .textBackgroundColor))
    .overlay(alignment: .top) { progress }
    .toolbar {
      ToolbarItem(placement: .navigation) {
        Button("Course", systemImage: "chevron.left", action: back)
          .help("Back to the course")
      }
    }
    .task(id: lessonID) { await model.loadLesson(course: courseID, lesson: lessonID) }
    // The lesson's details and its evidence are separate reads with separate failures. Coming
    // back from the conversation recreates this page, so both are current again.
    .task(id: lessonID) { await model.loadEvidence(course: courseID, lesson: lessonID) }
    .task(id: model.detailLoading) {
      loadingShown = false
      guard model.detailLoading else { return }
      try? await delayLoading(.milliseconds(500))
      if !Task.isCancelled { loadingShown = true }
    }
    .onDisappear { action?.cancel() }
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
      CourseStartButton(state: detail.state, busy: model.isStarting,
                        failure: model.startFailure.flatMap {
                          $0.lesson == detail.id ? $0 : nil
                        }) { startLesson(detail.id) }
      outcomes(detail)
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
    let read = model.evidenceLesson == detail.id ? model.evidence : nil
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
        evidenceNote(CourseEvidenceText.absent)
      case .failed(let message):
        VStack(alignment: .leading, spacing: 8) {
          Label(message, systemImage: "exclamationmark.triangle")
            .foregroundStyle(.red)
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
          Button("Retry") {
            action = Task { await model.loadEvidence(course: courseID, lesson: lessonID) }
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
