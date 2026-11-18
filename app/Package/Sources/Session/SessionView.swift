import Connection
import Questions
import ShortcutKit
import SwiftUI

public struct SessionView<DevelopmentControls: View>: View {
  @Bindable private var model: SessionModel
  @State private var actions = SessionActions()
  @State private var showingLabs = false
  @State private var showingDevelopmentControls = false
  private let developmentControls: DevelopmentControls
  @FocusState private var composerFocused: Bool
  @Environment(\.displayScale) private var displayScale
  /// Set once an open has taken longer than `connectingDelay`, so a quick open shows no flash.
  @State private var connectingShown = false
  private static var connectingDelay: Duration { .milliseconds(500) }
  private let review: ReviewBankModel?
  private let shortcuts: ShortcutStore
  private let labs: [LabCatalog.Lab]
  private let startPractice: (@MainActor () async throws -> Void)?
  private let practiceStartPending: Bool
  private let practiceStartBusy: Bool

  /// `labs` are the course catalog entries the learner may explicitly choose from.
  public init(model: SessionModel, labs: [LabCatalog.Lab] = [], review: ReviewBankModel? = nil,
              startPractice: (@MainActor () async throws -> Void)? = nil,
              practiceStartPending: Bool = false, practiceStartBusy: Bool = false,
              shortcuts: ShortcutStore = .shared,
              @ViewBuilder developmentControls: () -> DevelopmentControls = { EmptyView() }) {
    self.developmentControls = developmentControls()
    self.startPractice = startPractice
    self.practiceStartPending = practiceStartPending
    self.practiceStartBusy = practiceStartBusy
    self.shortcuts = shortcuts
    self.model = model
    self.review = review
    self.labs = labs
  }

  public var body: some View {
    VStack(spacing: 0) {
      SessionReadingView(model: model, review: review, shortcuts: shortcuts)
        .id(model.sessionID)
        .overlay(alignment: .top) {
          // The hard scroll-edge effect does not promise a hairline:
          // developer.apple.com/documentation/swiftui/scrolledgeeffectstyle/hard
          // Overlaying preserves the scroll view's native toolbar safe-area inset.
          Color(nsColor: .separatorColor)
            .frame(height: 1 / displayScale)
            .accessibilityHidden(true)
            .allowsHitTesting(false)
        }
      composer
        .frame(maxWidth: 980, alignment: .leading)
        .padding(.horizontal, 28)
        .padding(.top, 12)
        .padding(.bottom, 20)
        .frame(maxWidth: .infinity)
    }
    .background(Color(nsColor: .textBackgroundColor))
    .focusedSceneValue(\.learningSessionCommands,
                       SessionCommandActions(model: model, actions: actions))
    .navigationSubtitle(model.positionTitle.map { "\(phaseLabel) · \($0)" } ?? phaseLabel)
    .toolbar {
      ToolbarItem(placement: .automatic) {
        if model.phase == .practice {
          Text("Live practice").foregroundStyle(.secondary)
        } else if let lab = model.associatedLab {
          Text("Lab: \(lab)").foregroundStyle(.secondary)
            .help("This session uses the \(lab) lab")
        } else {
          Button("Lab", systemImage: "books.vertical") { showingLabs.toggle() }
            .labelStyle(.titleAndIcon)
            .help("Use a lab")
            .accessibilityLabel("Use a lab")
            .popover(isPresented: $showingLabs) {
              LabChooserView(labs: labs, block: model.labChoiceBlock) { lab in
                showingLabs = false
                run { try await model.useLab(lab) }
              }
            }
        }
      }
      ToolbarItem(placement: .automatic) {
        Menu("More", systemImage: "ellipsis") {
          Button("Reconnect", systemImage: "arrow.clockwise") { actions.reconnect(model: model) }
            .disabled(model.sessionID == nil)
          if DevelopmentControls.self != EmptyView.self {
            Button("Development controls", systemImage: "slider.horizontal.3") {
              showingDevelopmentControls.toggle()
            }
          }
        }
        .labelStyle(.iconOnly)
        .menuIndicator(.hidden)
        .help("Reconnect and Development controls")
        .popover(isPresented: $showingDevelopmentControls) { developmentControls }
      }
      ToolbarItemGroup(placement: .primaryAction) {
        if let startPractice, practiceStartPending || (model.hasMap && model.phase != .practice) {
          Button(practiceStartPending ? "Retry practice start" : "Practice",
                 systemImage: "pencil.and.outline") { run(startPractice) }
            .labelStyle(.titleAndIcon)
            .disabled(practiceStartBusy || (!practiceStartPending && !model.canStartPractice))
            .help("Start a separate practice session from this saved learning plan")
        }
      }
    }
    .task(id: model.isConnecting) {
      connectingShown = false
      guard model.isConnecting else { return }
      try? await Task.sleep(for: Self.connectingDelay)
      if !Task.isCancelled { connectingShown = true }
    }
    .onDisappear {
      actions.cancel()
      model.close()
    }
  }

  private var composer: some View {
    VStack(alignment: .leading, spacing: 10) {
      if let review {
        if let notice = review.notice { Text(notice).foregroundStyle(.secondary) }
        if let error = review.error { Text(error).foregroundStyle(.red) }
        if review.pendingCommand != nil {
          Button("Reload Review and retry the same action") { run { await review.retry() } }
            .disabled(review.busy)
        }
      }
      if let error = model.error {
        Label(error, systemImage: "exclamationmark.triangle")
          .foregroundStyle(.red)
          .textSelection(.enabled)
          .quietArrival()
      }
      if model.hasPendingCommand {
        Button(model.pendingConfirmedMissing ? "Retry the same command" : "Check saved command") {
          run { try await model.retryPending() }
        }
        .disabled(model.isSubmitting)
      }
      if model.replyFailed {
        if model.error == nil {
          Text("The tutor could not finish the reply. Your saved input is kept.")
            .foregroundStyle(.secondary)
        }
        Button("Retry reply") { run { try await model.retryReply() } }
          .disabled(!model.canRetryReply)
      }
      if model.replyMissing || model.replyStalled {
        WorkingStatusView(status: model.replyMissing ? "The tutor didn't reply" :
          "The tutor stopped before asking the next question.", working: false)
          .quietArrival()
        Button("Try again") { run { try await model.continueInterrupted() } }
          .disabled(!model.canContinue)
      } else if model.recovery.allowsContinue {
        Button(continueTitle) { run { try await model.continueInterrupted() } }
          .disabled(!model.canContinue)
      }
      if let status = SessionView<EmptyView>.status(model, connectingShown: connectingShown) {
        // One view per status, so a new status ("Writing a question…") arrives quietly.
        WorkingStatusView(status: status, working: model.isRunning || model.writingQuestion)
          .id(status)
          .quietArrival()
      }
      if !model.queuedSteers.isEmpty {
        QueuedSteersView(steers: model.queuedSteers, canDismiss: model.canDismissSteer) { id in
          run { try await model.dismissSteer(id) }
        }
      }
      // Like upstream's dock, a pending question is the only input: the message field
      // returns after an authoritative answer or skip. Status, errors and recovery stay.
      if !model.hasOpenQuestion {
        if model.phase == .practice {
          Text(model
            .activePracticeProblem == nil ?
            "Ask about the last problem, or move on when you’re ready." : "Your thinking")
            .font(.system(size: 14)).foregroundStyle(.secondary)
          if model.activePracticeProblem == nil {
            // Not while running: canSend now queues (decisions.md §35), and a queued second
            // "Next problem" would ask for a problem the learner did not choose.
            Button("Next problem") { run { try await model.send("Next problem") } }
              .disabled(!model.canSend || model.isRunning)
          }
        }
        HStack(alignment: .bottom, spacing: 10) {
          TextField(composerPrompt, text: $model.draft, axis: .vertical)
            .lineLimit(1...6)
            .textFieldStyle(.plain)
            .font(.system(size: 16))
            .focused($composerFocused)
            .lessonFieldShortcuts(
              shortcuts,
              context: .composer,
              action: .send,
              perform: sendMessage
            )
            .padding(.vertical, 3)
            .frame(minHeight: 28)
            .disabled(!model.canSend)
          if SessionView<EmptyView>.offersStop(model) {
            ComposerActionButton(stop: true, enabled: model.isRunning) {
              run { try await model.abort() }
            }
            .help(shortcuts.composerHelp("Stop the current tutor turn", action: .stop))
          } else if model.activePracticeProblem != nil {
            Button("Submit thinking", action: sendMessage)
              .help(shortcuts.composerHelp("Submit thinking"))
              .disabled(!canSendMessage)
          } else {
            ComposerActionButton(stop: false, enabled: canSendMessage, action: sendMessage)
              .help(shortcuts.composerHelp(
                model.isRunning ? "Queue message for the tutor’s next step" : "Send message"
              ))
          }
        }
        .padding(.leading, 16)
        .padding(.trailing, 8)
        .padding(.vertical, 8)
        .modifier(ComposerSurface(focused: composerFocused))
        .quietArrival()
      }
    }
  }

  private var canSendMessage: Bool {
    model.canSend && !model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  private func sendMessage() {
    guard canSendMessage else { return }
    run { try await model.send(model.draft) }
  }

  /// The three saved phases.
  private var phaseLabel: String {
    switch model.phase {
    case .probe: return "Probe"
    case .plan: return "Plan"
    case .teach: return "Teach"
    case .practice: return "Practice"
    }
  }

  private var continueTitle: String {
    if model.teacherPending { return "Continue to planning" }
    return model.replyAborted ? "Continue stopped reply" : "Continue interrupted turn"
  }

  private var composerPrompt: String {
    SessionView<EmptyView>.prompt(model, connectingShown: connectingShown)
  }

  private func run(_ action: @escaping @MainActor () async throws -> Void) {
    actions.run(model: model, action)
  }
}

extension SessionView where DevelopmentControls == EmptyView {
  static func offersStop(_ model: SessionModel) -> Bool {
    model.isRunning && model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  /// The one quiet status line above the field. A normal open reads as connecting, and only
  /// after `connectingDelay`; a dropped connection or a failed open reads as disconnected.
  static func status(_ model: SessionModel, connectingShown: Bool) -> String? {
    if model.writingQuestion { return "Writing a question…" }
    if model.isRunning {
      if model.isConnected {
        if let status = model.sourceReadingStatus { return status }
        if model.streamingText { return "Writing the next step…" }
      }
      return "Working…"
    }
    if model.isConnecting { return connectingShown ? "Connecting…" : nil }
    if model.sessionID != nil && !model.isConnected {
      return "Disconnected — reconnect to continue."
    }
    return nil
  }

  /// Says why the disabled field cannot send, or invites a message.
  static func prompt(_ model: SessionModel, connectingShown: Bool) -> String {
    if model.isConnecting {
      if connectingShown { return "Connecting…" }
    } else if !model.isConnected {
      return "Reconnect to continue"
    }
    if model.replyAborted { return "Continue the stopped reply first" }
    if model.isRunning { return "Message the tutor’s next step" }
    if model.phase == .plan && model.hasMap {
      return "Approve the route or ask for changes"
    }
    if model.phase == .practice && model
      .activePracticeProblem !=
      nil { return "Work here, think out loud. Ask for a hint when you need one." }
    return "Message the tutor"
  }

}
