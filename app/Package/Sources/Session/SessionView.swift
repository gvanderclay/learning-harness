import Connection
import Questions
import SwiftUI

public struct SessionView: View {
  @Bindable private var model: SessionModel
  @State private var actionTask: Task<Void, Never>?
  @State private var showingLabs = false
  @State private var composerSelection: TextSelection?
  /// Set once an open has taken longer than `connectingDelay`, so a quick open shows no flash.
  @State private var connectingShown = false
  private static let connectingDelay = Duration.milliseconds(500)
  private let labs: [LabCatalog.Lab]

  /// `labs` are the course catalog entries the learner may explicitly choose from.
  public init(model: SessionModel, labs: [LabCatalog.Lab] = []) {
    self.model = model
    self.labs = labs
  }

  public var body: some View {
    VStack(spacing: 0) {
      SessionReadingView(model: model)
        .id(model.sessionID)
      composer
        .frame(maxWidth: 980, alignment: .leading)
        .padding(.horizontal, 28)
        .padding(.top, 12)
        .padding(.bottom, 20)
        .frame(maxWidth: .infinity)
    }
    .background(Color(nsColor: .textBackgroundColor))
    .toolbar {
      ToolbarItem(placement: .automatic) {
        Text(phaseLabel)
          .foregroundStyle(.secondary)
          .help(model.positionTitle.map { "You are here: \($0)" } ?? phaseLabel)
      }
      if model.mode == .teacher {
        ToolbarItem(placement: .automatic) {
          if let lab = model.associatedLab {
            Text("Lab: \(lab)").foregroundStyle(.secondary)
              .help("This session uses the \(lab) lab")
          } else {
            Button("Use a lab", systemImage: "books.vertical") { showingLabs.toggle() }
              .help("Choose a lab for this session")
              .popover(isPresented: $showingLabs) {
                LabChooserView(labs: labs, block: model.labChoiceBlock) { lab in
                  showingLabs = false
                  run { try await model.useLab(lab) }
                }
              }
          }
        }
      }
      ToolbarItemGroup(placement: .primaryAction) {
        Button("Reconnect", systemImage: "arrow.clockwise") {
          run { if let id = model.sessionID { try await model.open(id) } }
        }
        .disabled(model.sessionID == nil)
        .help("Reconnect and restore saved history")
        Button("Abort", systemImage: "stop") { run { try await model.abort() } }
          .disabled(!model.isRunning)
          .help("Stop the current tutor turn")
      }
    }
    .task(id: model.isConnecting) {
      connectingShown = false
      guard model.isConnecting else { return }
      try? await Task.sleep(for: Self.connectingDelay)
      if !Task.isCancelled { connectingShown = true }
    }
    .onDisappear {
      actionTask?.cancel()
      model.close()
    }
  }

  private var composer: some View {
    VStack(alignment: .leading, spacing: 10) {
      if let error = model.error {
        Label(error, systemImage: "exclamationmark.triangle")
          .foregroundStyle(.red)
          .textSelection(.enabled)
      }
      if model.hasPendingCommand {
        Button(model.pendingConfirmedMissing ? "Retry the same command" : "Check saved command") {
          run { try await model.retryPending() }
        }
        .disabled(model.isSubmitting)
      }
      if model.replyFailed && !model.assessmentOnly {
        if model.error == nil {
          Text("The tutor could not finish the reply. Your saved input is kept.")
            .foregroundStyle(.secondary)
        }
        Button("Retry reply") { run { try await model.retryReply() } }
          .disabled(!model.canRetryReply)
      }
      if model.recovery.allowsContinue && !model.assessmentOnly {
        Button(continueTitle) { run { try await model.continueInterrupted() } }
          .disabled(!model.canContinue)
      }
      if let status = Self.status(model, connectingShown: connectingShown) {
        Text(status).foregroundStyle(.secondary)
      }
      // Like upstream's dock, a pending question is the only input: the message field
      // returns after an authoritative answer or skip. Status, errors and recovery stay.
      if !model.hasOpenQuestion {
        HStack(alignment: .bottom, spacing: 12) {
          TextField(composerPrompt, text: $model.draft, selection: $composerSelection,
                    axis: .vertical)
            .lineLimit(1...6)
            .onKeyPress(.return, phases: [.down, .repeat]) { press in
              if press.modifiers.contains(.shift) {
                LineBreak.insert(into: &model.draft, selection: &composerSelection)
                return .handled
              }
              if press.phase == .down { sendMessage() }
              return .handled
            }
            .textFieldStyle(.plain)
            .padding(10)
            .background(.quaternary, in: .rect(cornerRadius: 6))
            .disabled(!model.canSend)
          Button("Send", systemImage: "arrow.up", action: sendMessage)
            .labelStyle(.iconOnly)
            .help("Send message (Return). Shift-Return inserts a new line.")
            .disabled(!canSendMessage)
        }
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

  /// Legacy probes keep their two labels. Learning sessions show the three saved phases.
  private var phaseLabel: String {
    if model.mode == .assessmentOnly { return model.teacherReady ? "Probe complete" : "Probe" }
    switch model.phase {
    case .probe: return "Probe"
    case .plan: return "Plan"
    case .teach: return "Teach"
    }
  }

  private var continueTitle: String {
    if model.teacherPending { return "Continue to planning" }
    return model.replyAborted ? "Continue stopped reply" : "Continue interrupted turn"
  }

  private var composerPrompt: String { Self.prompt(model, connectingShown: connectingShown) }

  /// The one quiet status line above the field. A normal open reads as connecting, and only
  /// after `connectingDelay`; a dropped connection or a failed open reads as disconnected.
  static func status(_ model: SessionModel, connectingShown: Bool) -> String? {
    if model.writingQuestion { return "Writing a question…" }
    if model.isRunning { return "Tutor is working…" }
    if model.isConnecting { return connectingShown ? "Connecting…" : nil }
    if model.sessionID != nil && !model.isConnected {
      return "Disconnected — reconnect to continue."
    }
    return nil
  }

  /// Says why the disabled field cannot send, or invites a message.
  static func prompt(_ model: SessionModel, connectingShown: Bool) -> String {
    if model.assessmentOnly { return "Probe complete — your starting point is saved." }
    if model.isConnecting {
      if connectingShown { return "Connecting…" }
    } else if !model.isConnected {
      return "Reconnect to continue"
    }
    if model.replyAborted { return "Continue the stopped reply first" }
    if model.phase == .plan && model.mode == .teacher && model.hasMap {
      return "Approve the route or ask for changes"
    }
    return "Message the tutor"
  }

  private func run(_ action: @escaping @MainActor () async throws -> Void) {
    actionTask?.cancel()
    let session = model.sessionID
    actionTask = Task {
      guard !Task.isCancelled, model.sessionID == session else { return }
      do {
        try await action()
      } catch is CancellationError {
      } catch {
        guard !Task.isCancelled, model.sessionID == session else { return }
        if model.error == nil {
          model.error = "The action could not finish. Reconnect to check saved state."
        }
      }
    }
  }
}
