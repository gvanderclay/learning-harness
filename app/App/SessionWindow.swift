import Connection
import Foundation
import Session
import ShortcutKit
import SwiftUI

private extension Notification.Name {
  static let courseRemoval = Notification.Name("dev.learningharness.app.courseRemoval")
}

struct SessionWindow: View {
  let shortcuts: ShortcutStore

  @State private var review: ReviewBankModel?
  @State private var showingReview = false
  @State private var model: SessionModel?
  @State private var connection: BackendConnection?
  @State private var entry: LabEntryModel?
  @State private var courses: CoursesModel?
  @State private var selection = WindowSelection()
  @State private var opening = false
  @State private var showingDevelopmentSession = false
  @State private var session = ""
  @State private var recall = false
  @State private var showingDevelopmentControls = false
  @State private var presentedRemoval: CourseRemovalPrompt?
  @State private var courseRemovalTask: Task<Void, Never>?
  @State private var confirmingFinish = false
  @State private var error: String?
  @State private var busy = false
  @State private var createID = UUID()
  @State private var createRequest: CreateRequest?
  @State private var actionTask: Task<Void, Never>?
  /// Shown by default and remembered per window (owner, 2026-11-08; HIG Sidebars: avoid
  /// hiding the sidebar by default). View › Show/Hide Sidebar and the toolbar update the same state.
  @SceneStorage("savedLearningSidebarShown") private var sidebarShown = true

  private struct CreateRequest {
    let recall: Bool
    let id: UUID
  }

  var body: some View {
    NavigationSplitView(columnVisibility: columnVisibility) {
      Group {
        if let entry {
          SavedLearningSidebar(model: entry, courses: courses, selection: selectionBinding,
                               delete: deleteSaved)
            .disabled(!canSwitchDevelopmentSession)
        } else {
          List {}
        }
      }
      .navigationSplitViewColumnWidth(min: 200, ideal: 260, max: 360)
    } detail: {
      detail
    }
    .focusedSceneValue(\.learningSidebar, LearningSidebarAction(
      shown: sidebarShown,
      toggle: { sidebarShown.toggle() }
    ))
    .focusedSceneValue(\.reloadSavedLearning, ReloadSavedLearningAction(
      enabled: entry != nil && entry?
        .busy == false && !busy && createRequest == nil && !opening && courses?.removalBusy != true,
      perform: reloadSavedLearning
    ))
    // A turn ending or a question appearing can change a row's status.
    .task(id: model?.savedStatusChanges) { await entry?.refreshSaved() }
    .task(id: model?.deletedSessionID) { await handleDeletedSession() }
    .onChange(of: selection) { _, _ in courses?.cancelCourseRemoval() }
    .onChange(of: showingReview) { _, review in
      if review { courses?.cancelCourseRemoval() }
    }
    .onChange(of: courses?.removalPrompt) { _, prompt in presentedRemoval = prompt }
    .onChange(of: presentedRemoval) { previous, prompt in
      if let previous, prompt == nil, courses?.removalPrompt == previous {
        courses?.cancelCourseRemoval()
      }
    }
    .onChange(of: courses?.removalResolution) { _, result in
      if let result { applyCourseRemovalResolution(result) }
    }
    .onReceive(NotificationCenter.default.publisher(for: .courseRemoval)) { notice in
      if let event = notice.object as? CourseRemovalBroadcast { receiveCourseRemoval(event) }
    }
    .task { await configure() }
    .onDisappear {
      courseRemovalTask?.cancel()
      courses?.cancelCourseRemoval()
      actionTask?.cancel()
      model?.close()
    }
  }

  private var columnVisibility: Binding<NavigationSplitViewVisibility> {
    Binding(
      get: { sidebarShown ? .all : .detailOnly },
      set: { sidebarShown = $0 != .detailOnly }
    )
  }

  /// One sidebar selection: a course or a saved session. Choosing either clears the other.
  private var selectionBinding: Binding<SidebarSelection?> {
    Binding(
      get: { selection.sidebar },
      set: { value in
        guard let value else { return }
        switch value {
        case .course(let id): openCourse(id)
        case .session(let id): openSaved(id)
        }
      }
    )
  }

  private var detail: some View {
    VStack(spacing: 0) {
      if let courses {
        CourseRemovalStatusView(
          message: courses.removalNotice,
          activity: courses.removalActivity,
          reload: courses.removalNeedsReload ? { reloadCourseRemoval() } : nil,
          dismiss: courses.dismissCourseRemovalNotice
        )
      }
      if let error {
        Label(error, systemImage: "exclamationmark.triangle")
          .foregroundStyle(.red)
          .textSelection(.enabled)
          .padding()
      }
      if showingReview, let review {
        ReviewBankView(model: review, openSource: openReviewSource)
      } else if let course = selection.course, let courses {
        if selection.courseLesson != nil, let model {
          session(model)
        } else if let lesson = selection.lesson {
          CourseLessonView(model: courses, courseID: course, lessonID: lesson,
                           openLesson: openLesson, startLesson: startLesson,
                           takeAgain: retakeLesson, back: backToCourse)
        } else {
          coursePage(courses, course: course)
        }
      } else if let model, showsSession {
        session(model)
      } else if let entry {
        LabEntryView(model: entry, shortcuts: shortcuts).disabled(createRequest != nil)
      } else {
        ContentUnavailableView(
          "Local learning session", systemImage: "text.book.closed",
          description: Text(
            "Launch with just app or just app-live to connect to the local backend."
          )
        )
      }
    }
    .frame(minWidth: 480, minHeight: 420)
    .background(Color(nsColor: .textBackgroundColor))
    .toolbarBackground(Color(nsColor: .textBackgroundColor), for: .windowToolbar)
    .toolbarBackgroundVisibility(.visible, for: .windowToolbar)
    .navigationTitle(windowTitle)
    .toolbar {
      ToolbarItem {
        Button(
          showingReview ? "Back to learning" : "Review",
          systemImage: showingReview ? "chevron.left" : "bookmark"
        ) {
          if showingReview { closeReview() } else { showingReview = true }
        }
        .labelStyle(.titleAndIcon)
        .disabled(review == nil || !canSwitchDevelopmentSession)
      }
      if !showingReview && (courseLessonOpen || showsSession) {
        ToolbarItem(placement: .navigation) {
          if courseLessonOpen {
            Button("Course", systemImage: "chevron.left", action: returnToCourse)
              .help("Back to the course")
              .disabled(!canSwitchDevelopmentSession)
          } else {
            Button("Learning", systemImage: "chevron.left", action: returnToEntry)
              .disabled(!canSwitchDevelopmentSession)
          }
        }
      }
      if courseLessonOpen, let model, model.courseLesson != nil {
        ToolbarItem(placement: .primaryAction) {
          finishLessonButton(model)
        }
      }
      if showingReview || !showingSession {
        ToolbarItem(placement: .automatic) {
          Menu("More", systemImage: "ellipsis") {
            if selection.course != nil, !showingReview {
              Button("Build Report", systemImage: "doc.text") { courses?.showReport() }
                .disabled(courses?.page == nil || courses?.reportHidden != true
                  || courses?.removalBusy == true)
              if let course = courseRemovalDestination, let courses {
                Divider()
                courseRemovalCommands(courses, course: course)
              }
              Divider()
            }
            Button("Development controls", systemImage: "slider.horizontal.3") {
              showingDevelopmentControls.toggle()
            }
          }
          .labelStyle(.iconOnly)
          .menuIndicator(.hidden)
          .help("More")
          .popover(isPresented: $showingDevelopmentControls) { developmentControls }
        }
      }
    }
    .alert(CourseFinishCopy.failureTitle, isPresented: finishFailurePresented,
           presenting: courses?.finishFailure) { failure in
      switch failure.recovery {
      case .retry:
        Button(CourseFinishCopy.retry, action: retryFinishCourseLesson)
        Button("Cancel", role: .cancel) { courses?.dismissFinishFailure() }
      case .reloadLesson, .dismiss:
        Button(CourseFinishCopy.backToLesson, action: returnToLessonAfterFinishFailure)
        Button("Cancel", role: .cancel) { courses?.dismissFinishFailure() }
      }
    } message: { failure in
      Text(failure.message)
    }
  }

  private func coursePage(_ courses: CoursesModel, course: CourseID) -> some View {
    CoursePageView(model: courses, courseID: course, openLesson: openLesson,
                   startLesson: startLesson)
      .alert(presentedRemoval?.title ?? "", isPresented: removalPresented,
             presenting: presentedRemoval) { shown in
        Button("Cancel", role: .cancel) { courses.cancelCourseRemoval() }
          .keyboardShortcut(.defaultAction)
        Button(shown.action.confirmationLabel, role: .destructive) {
          confirmCourseRemoval(shown)
        }
      } message: { shown in
        Text(shown.message)
      }
  }

  private var removalPresented: Binding<Bool> {
    Binding(
      get: { presentedRemoval != nil },
      set: { if !$0 { presentedRemoval = nil } }
    )
  }

  private func courseRemovalCommands(_ courses: CoursesModel, course: CourseID) -> some View {
    Group {
      Button("Reset Course…", systemImage: "arrow.counterclockwise") {
        prepareCourseRemoval(.reset, for: course)
      }
      Button("Delete Course…", systemImage: "trash", role: .destructive) {
        prepareCourseRemoval(.delete, for: course)
      }
    }
    .disabled(!canSwitchDevelopmentSession || !courses.canPrepareRemoval(for: course))
  }

  private func deleteSaved(_ id: SessionID) {
    guard canSwitchDevelopmentSession, let entry else { return }
    actionTask = Task {
      do {
        try await entry.deleteSaved(id)
        if model?.sessionID == nil { showingDevelopmentSession = false }
        error = nil
      } catch {
        self.error = "Could not delete the session. Reload Saved Learning to check its saved state."
      }
    }
  }

  private func openSaved(_ id: SessionID) {
    guard canSwitchDevelopmentSession, let entry else { return }
    if showingReview { openReviewSource(id); return }
    guard id != selection.session else { return }
    courses?.cancelCourseRemoval()
    courses?.dismissCourseRemovalNotice()
    // Commit native List selection in its setter, not after the watch has restored history.
    selection.choose(.session(id))
    opening = true
    actionTask = Task {
      defer { opening = false }
      await entry.openSaved(id)
      // The row replaced any development session, or failed back to the start screen.
      showingDevelopmentSession = false
      if !entry.showingSession { selection.closeSession() }
    }
  }

  private func openCourse(_ id: CourseID) {
    guard canSwitchDevelopmentSession else { return }
    courses?.cancelCourseRemoval()
    courses?.dismissCourseRemovalNotice()
    let wasCourseLesson = courseLessonOpen
    selection.choose(.course(id))
    if showingReview { showingReview = false }
    if wasCourseLesson {
      leaveCourseLesson()
    } else if showingSession {
      returnToEntry()
    }
  }

  private func openLesson(_ id: String) {
    selection.openLesson(id)
  }

  private func backToCourse() {
    selection.closeLesson()
  }

  /// One request for a lesson's Start or Carry On. It is safe to repeat, so a second click
  /// while the request or the open is unfinished does nothing.
  private func startLesson(_ lesson: String, courseVersion: String) {
    guard let courses, let course = selection.course, let entry else { return }
    actionTask = Task {
      await courses.start(lesson, course: course, courseVersion: courseVersion) { id in
        guard selection.course == course else { return false }
        await entry.openCourseLesson(id)
        guard selection.course == course, entry.showingSession, !Task.isCancelled else {
          return false
        }
        showingDevelopmentSession = false
        selection.openCourseLesson(id, courseVersion: courseVersion)
        return true
      }
      // The sidebar's in-progress count comes from the course list, not the page.
      guard courses.startFailure == nil, !Task.isCancelled else { return }
      await courses.load()
    }
  }

  /// Back from a course lesson to its course page, which loads again so its state is current.
  private func returnToCourse() {
    guard canSwitchDevelopmentSession else { return }
    selection.closeCourseLesson()
    leaveCourseLesson()
  }

  /// The session is closed, not aborted: a running turn keeps running, as for a saved session.
  private func leaveCourseLesson() {
    entry?.closeSession()
    model?.close()
  }

  private var courseLessonOpen: Bool { selection.courseLesson != nil }

  private var courseRemovalDestination: CourseID? {
    guard !showingReview, !courseLessonOpen, selection.lesson == nil else { return nil }
    return selection.course
  }

  private func prepareCourseRemoval(_ action: CourseRemovalAction, for course: CourseID) {
    guard courseRemovalDestination == course, canSwitchDevelopmentSession, let courses,
          courses.canPrepareRemoval(for: course) else { return }
    courseRemovalTask = Task { await courses.prepareCourseRemoval(action, for: course) }
  }

  private func confirmCourseRemoval(_ shown: CourseRemovalPrompt) {
    guard courseRemovalDestination == shown.course, canSwitchDevelopmentSession,
          let courses, courses.authorizeCourseRemoval(shown) else { return }
    courseRemovalTask = Task { await courses.applyCourseRemoval() }
  }

  private func reloadCourseRemoval() {
    guard let courses, courses.removalNeedsReload else { return }
    courseRemovalTask = Task { await courses.reloadAfterCourseRemoval() }
  }

  private func applyCourseRemovalResolution(_ result: CourseRemovalResolution) {
    if let store = entry?.catalog?.storeID, result.receipt != nil || result.leaveCourse {
      NotificationCenter.default.post(
        name: .courseRemoval, object: CourseRemovalBroadcast(storeID: store, change: result)
      )
    }
    if selection.course == result.course, result.receipt != nil || result.leaveCourse {
      closeCourseConversation(in: result.course, removed: result.receipt != nil)
      selection.applyCourseRemoval(result)
    }
  }

  private func receiveCourseRemoval(_ event: CourseRemovalBroadcast) {
    guard let courses, event.change != courses.removalResolution,
          let storeID = entry?.catalog?.storeID, event.belongs(to: storeID) else { return }
    let observed = selection.courseLessonVersion ?? selection.course.flatMap {
      courses.observedVersion(of: $0, lesson: selection.lesson)
    }
    if courses.receiveCourseRemoval(
      event, storeID: storeID, selectedCourse: selection.course, selectedVersion: observed
    ) {
      closeCourseConversation(in: event.change.course, removed: event.change.receipt != nil)
      selection.closeCourse()
    }
    Task { await courses.load() }
  }

  private func closeCourseConversation(in course: CourseID, removed: Bool) {
    guard let model, model.courseLesson?.course == course, let id = model.sessionID else {
      return
    }
    if removed {
      model.forgetDeleted(id)
    } else {
      // A changed publication proves the route is stale, not that any particular
      // conversation was deleted. Close it without reporting a deletion.
      leaveCourseLesson()
    }
  }

  private func handleDeletedSession() async {
    guard let id = model?.deletedSessionID else { return }
    if selection.courseLesson == id, let course = selection.course {
      courses?.forgetRemovedCourseSession(in: course)
      selection.closeCourse()
      await courses?.load()
    } else if selection.session == id {
      showingDevelopmentSession = false
      showingReview = false
      selection.closeSession()
    }
    await entry?.refreshSaved()
  }

  /// The conversation shows finish failures as an alert; the lesson page shows the same model
  /// failure inline under its Finish button. Dismissing either clears the saved retry intent.
  private var finishFailurePresented: Binding<Bool> {
    Binding(
      get: { courseLessonOpen && courses?.finishFailure != nil },
      set: { presented in
        if !presented { courses?.dismissFinishFailure() }
      }
    )
  }

  private var showingSession: Bool {
    showingDevelopmentSession || entry?.showingSession == true
  }

  /// A course lesson's conversation shows only while it is the window's open session.
  private var showsSession: Bool {
    showingSession || courseLessonOpen
  }

  /// The toolbar title: the course goal on its page, the lesson title on its details or while
  /// its conversation is open, and the saved goal while a saved session shows.
  private var windowTitle: String {
    if showingReview { return "Review" }
    if let course = selection.course, let courses {
      if let id = selection.courseLesson {
        guard let model, model.sessionID == id, model.courseLesson != nil else {
          return "Lesson"
        }
        return model.windowTitle
      }
      if let lesson = selection.lesson {
        let loaded = courses.detail?.id == lesson ? courses.detail?.title.text : nil
        return WindowTitle.bounded(loaded ?? courses.page?.lesson(lesson)?.title ?? "Lesson")
      }
      if let page = courses.page, page.id == course { return WindowTitle.bounded(page.goal) }
      return "Course"
    }
    if showsSession { return model?.windowTitle ?? "Learning" }
    return "Learning Harness"
  }

  private func finishLessonButton(_ model: SessionModel) -> some View {
    Button { confirmingFinish = true } label: {
      HStack(spacing: 6) {
        if courses?.isFinishing == true { ProgressView().controlSize(.small) }
        Text(courses?.isFinishing == true ? CourseFinishCopy.finishing : CourseFinishCopy.button)
      }
    }
    .labelStyle(.titleAndIcon)
    .disabled(model.isRunning || model.revision < 1 || courses?.isMutating == true)
    .help(model.isRunning
      ? "Wait for the tutor to finish, then finish the lesson."
      : model.revision < 1
      ? "Wait for this attempt to save a revision, then finish the lesson."
      : "Finish this attempt and save its result.")
    .alert(CourseFinishCopy.title, isPresented: $confirmingFinish) {
      Button("Cancel", role: .cancel) {}
      Button("Finish Lesson", action: finishCourseLesson)
    } message: {
      Text(CourseFinishCopy.confirmation)
    }
  }

  /// One explicit Finish from an open lesson conversation. It goes back to the lesson details,
  /// which reads the immutable result; ordinary Course/back never calls this.
  private func finishCourseLesson() {
    guard let courses, let model, let session = model.sessionID,
          let lesson = model.courseLesson, model.revision > 0 else { return }
    let revision = model.revision
    actionTask = Task {
      await courses.finish(
        lesson.lesson, course: lesson.course, session: session,
        expectedRevision: revision
      )
      guard finishSucceeded(session) else { return }
      await courses.load()
    }
  }

  private func retryFinishCourseLesson() {
    guard let courses, let session = model?.sessionID else { return }
    actionTask = Task {
      await courses.retryFinish()
      _ = finishSucceeded(session)
      await courses.load()
    }
  }

  /// Closing the conversation after a committed finish shows the page that reads the result.
  private func finishSucceeded(_ session: SessionID) -> Bool {
    guard let courses, courses.finishFailure == nil,
          courses.result(for: session) != nil,
          let lesson = model?.courseLesson?.lesson else { return false }
    selection.closeCourseLesson()
    leaveCourseLesson()
    selection.openLesson(lesson)
    return true
  }

  /// An already-finished or changed attempt goes back to the lesson page, which reads its
  /// authoritative state; the conversation is never resumed as if it were still live.
  private func returnToLessonAfterFinishFailure() {
    guard let lesson = model?.courseLesson?.lesson else { return }
    courses?.dismissFinishFailure()
    selection.closeCourseLesson()
    leaveCourseLesson()
    selection.openLesson(lesson)
  }

  private func retakeLesson(_ lesson: String, predecessor: SessionID) {
    guard let courses, let course = selection.course, let entry else { return }
    let version = courses.observedVersion(of: course, lesson: lesson)
    actionTask = Task {
      await courses.retake(lesson, course: course, predecessor: predecessor) { id in
        guard selection.course == course else { return false }
        await entry.openCourseLesson(id)
        guard selection.course == course, entry.showingSession, !Task.isCancelled else {
          return false
        }
        showingDevelopmentSession = false
        selection.openCourseLesson(id, courseVersion: version)
        return true
      }
      guard courses.retakeFailure == nil, !Task.isCancelled else { return }
      await courses.load()
    }
  }

  private func session(_ model: SessionModel) -> some View {
    SessionView(model: model, labs: entry?.catalog?.labs ?? [], review: review, startPractice: {
      guard let source = model.sessionID, let entry else { return }
      try await entry.startPractice(from: source)
      showingDevelopmentSession = false
    }, practiceStartPending: entry?.hasPendingStart == true,
    practiceStartBusy: entry?.busy == true, shortcuts: shortcuts) {
      developmentControls
    }
  }

  private var developmentControls: some View {
    Form {
      Section("Create a session") {
        Toggle("Free recall", isOn: $recall).disabled(createRequest != nil)
        Button(createRequest == nil ? "Create session" : "Retry creation", action: create)
      }
      .disabled(!canRunDevelopmentAction)
      Section("Open a saved session") {
        TextField("Session ID", text: $session)
        Button("Open session", action: open)
      }
      .disabled(!canSwitchDevelopmentSession)
      if let id = model?.sessionID {
        Section("Current session ID") {
          Text(id.value).textSelection(.enabled)
        }
      }
    }
    .formStyle(.grouped)
    .frame(width: 360)
    .fixedSize(horizontal: false, vertical: true)
    .padding()
  }

  private func configure() async {
    let environment = ProcessInfo.processInfo.environment
    guard let address = BackendAddress(environment: environment) else {
      error = "Launch with just app or just app-live to connect to the local backend."
      return
    }
    let backend = BackendConnection(address: address)
    do {
      try await backend.awaitReadiness()
      connection = backend
      review = ReviewBankModel(connection: backend)
      let sessionModel = SessionModel(connection: backend)
      model = sessionModel
      let entryModel = LabEntryModel(connection: backend, session: sessionModel)
      entry = entryModel
      let coursesModel = CoursesModel(connection: backend)
      courses = coursesModel
      #if DEBUG
        if environment["LH_SWIFT_INTEGRATION"] == "1",
           let preview = environment["LH_FAUX_PREVIEW_SESSION"], !preview.isEmpty
        {
          session = preview
          await entryModel.load(automaticallyRecoverStart: false)
          await coursesModel.load()
          do {
            try await entryModel.performDevelopmentAction {
              try await sessionModel.open(SessionID(preview))
              try Task.checkCancellation()
              showingDevelopmentSession = true
              selection.choose(.session(SessionID(preview)))
            }
          } catch {
            self.error = "Could not open faux preview: \(error)"
          }
          return
        }
      #endif
      await entryModel.load()
      await coursesModel.load()
    } catch {
      self.error = "Backend is not ready."
    }
  }

  private var canSwitchDevelopmentSession: Bool {
    canRunDevelopmentAction && createRequest == nil && !opening && courses?.removalBusy != true
  }

  private var canRunDevelopmentAction: Bool {
    !busy && connection != nil && entry?.canUseDevelopmentControls == true
  }

  private func openReviewSource(_ id: SessionID) {
    guard canSwitchDevelopmentSession, let entry, let model else { return }
    selection.choose(.session(id))
    opening = true
    actionTask = Task {
      defer { opening = false }
      do {
        try await entry.performDevelopmentAction { try await model.open(id) }
        try Task.checkCancellation()
        showingDevelopmentSession = true
        showingReview = false
      } catch {
        self.error = "The source session could not be opened. It may be unavailable."
        selection.closeSession()
      }
    }
  }

  private func closeReview() {
    if showingSession, let id = model?.sessionID { openReviewSource(id) }
    else { showingReview = false }
  }

  private func returnToEntry() {
    guard canSwitchDevelopmentSession, let entry else { return }
    showingDevelopmentSession = false
    selection.closeSession()
    model?.close()
    actionTask = Task { await entry.showEntry() }
  }

  private func reloadSavedLearning() {
    guard let entry, !entry.busy, !busy, createRequest == nil, !opening,
          courses?.removalBusy != true else { return }
    if courses?.removalNeedsReload == true { reloadCourseRemoval(); return }
    let route = selection
    actionTask = Task {
      await entry.load()
      await courses?.load()
      guard route == selection, let course = route.course else { return }
      if let lesson = route.lesson {
        await courses?.loadLesson(course: course, lesson: lesson)
      } else if route.courseLesson == nil {
        await courses?.loadPage(course)
      }
    }
  }

  private func create() {
    guard canRunDevelopmentAction, let connection, let model, let entry else { return }
    let retrying = createRequest != nil
    let request = createRequest ?? CreateRequest(recall: recall, id: createID)
    createRequest = request
    busy = true
    actionTask = Task {
      var creationReturned = false
      defer { busy = false }
      do {
        try await entry.performDevelopmentAction {
          let id = try await connection.createLearning(
            recall: request.recall, createID: request.id
          )
          creationReturned = true
          try Task.checkCancellation()
          session = id.value
          try await model.open(id)
          try Task.checkCancellation()
          showingDevelopmentSession = true
          selection.choose(.session(id))
          createRequest = nil
          createID = UUID()
          error = nil
        }
      } catch {
        // Only a definitive first-create rejection establishes non-acceptance.
        // A retry rejection or a failed open cannot erase an earlier possible create.
        if !retrying && !creationReturned {
          switch error {
          case ConnectionFailure.invalid, ConnectionFailure.unauthorized,
               ConnectionFailure.missing, ConnectionFailure.conflict:
            createRequest = nil
            createID = UUID()
          default: break
          }
        }
        self.error = String(describing: error)
      }
    }
  }

  private func open() {
    guard canSwitchDevelopmentSession, let model, let entry else { return }
    let id = SessionID(session)
    busy = true
    actionTask = Task {
      defer { busy = false }
      do {
        try await entry.performDevelopmentAction {
          try await model.open(id)
          try Task.checkCancellation()
          showingDevelopmentSession = true
          selection.choose(.session(id))
          error = nil
        }
      } catch { self.error = String(describing: error) }
    }
  }
}
