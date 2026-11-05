import Connection
import Questions
import SwiftUI

public struct SessionView: View {
  @Bindable private var model: SessionModel
  @State private var actionTask: Task<Void, Never>?

  public init(model: SessionModel) { self.model = model }

  public var body: some View {
    VStack(spacing: 0) {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 28) {
          if model.sessionID == nil {
            ContentUnavailableView(
              "Open a learning session", systemImage: "text.book.closed",
              description: Text(
                "Use Development controls in the toolbar to create or open a faux session."
              )
            )
          }
          ForEach(model.entries) { entry in
            switch entry.content {
            case .text(let author, let markdown, let failed):
              VStack(alignment: .leading, spacing: 6) {
                Text(author == .learner ? "You" : "Tutor")
                  .font(.subheadline.weight(.medium))
                  .foregroundStyle(.secondary)
                LessonContent(markdown: markdown)
                if failed { Text("Interrupted reply").foregroundStyle(.secondary) }
              }
            case .question(let card):
              QuestionCardView(card: card) { submission in
                do { try await model.answer(card.id, draft: submission) } catch {
                  model.error = String(describing: error)
                }
              }
              .disabled(card.result == nil && !model.canAnswer)
            case .handoff(let assessment):
              AssessmentView(assessment: assessment)
            case .interruptedTool(let text):
              Text(text).foregroundStyle(.secondary)
            }
          }
          if !model.progress.isEmpty { LessonContent(markdown: model.progress) }
        }
        .frame(maxWidth: 680, alignment: .leading)
        .padding(.horizontal, 28)
        .padding(.vertical, 32)
        .frame(maxWidth: .infinity)
      }
      composer
        .frame(maxWidth: 680, alignment: .leading)
        .padding(.horizontal, 28)
        .padding(.top, 12)
        .padding(.bottom, 20)
        .frame(maxWidth: .infinity)
    }
    .background(Color(nsColor: .textBackgroundColor))
    .toolbar {
      ToolbarItem(placement: .automatic) {
        Text(model.teacherReady ? "Probe complete" : "Probe")
          .foregroundStyle(.secondary)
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
        Button("Retry the same command") { run { try await model.retryPending() } }
          .disabled(model.isSubmitting)
      }
      if model.continuation != nil {
        Button("Continue interrupted turn") { run { try await model.continueInterrupted() } }
          .disabled(!model.canContinue)
      }
      if model.writingQuestion {
        Text("Writing a question…").foregroundStyle(.secondary)
      } else if model.isRunning {
        Text("Tutor is working…").foregroundStyle(.secondary)
      } else if model.sessionID != nil && !model.isConnected {
        Text("Disconnected — reconnect to continue.").foregroundStyle(.secondary)
      }
      HStack(alignment: .bottom, spacing: 12) {
        TextField(composerPrompt, text: $model.draft, axis: .vertical)
          .lineLimit(1...6)
          .onKeyPress(.return, phases: [.down, .repeat]) { press in
            if press.modifiers.contains(.shift) { return .ignored }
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

  private var canSendMessage: Bool {
    model.canSend && !model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  private func sendMessage() {
    guard canSendMessage else { return }
    run { try await model.send(model.draft) }
  }

  private var composerPrompt: String {
    if model.teacherReady { return "Probe complete — your starting point is saved." }
    if model.entries.contains(where: {
      if case .question(let card) = $0.content { return card.result == nil }
      return false
    }) {
      return "Answer or skip to continue the conversation."
    }
    return "Message the tutor"
  }

  private func run(_ action: @escaping @MainActor () async throws -> Void) {
    actionTask?.cancel()
    actionTask = Task {
      do { try await action() } catch is CancellationError {} catch {
        model.error = String(describing: error)
      }
    }
  }
}
