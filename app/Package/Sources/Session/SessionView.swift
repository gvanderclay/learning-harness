import Connection
import Questions
import SwiftUI

public struct SessionView: View {
  @Bindable private var model: SessionModel
  @State private var actionTask: Task<Void, Never>?

  public init(model: SessionModel) { self.model = model }

  public var body: some View {
    VStack(alignment: .leading) {
      HStack {
        Text(model.teacherReady ? "Teacher ready" : "Probe").font(.headline)
        Spacer()
        Text(
          model.isConnected ? (model.isRunning ? "Tutor is working" : "Connected") : "Disconnected"
        )
        Button("Reconnect") { run { if let id = model.sessionID { try await model.open(id) } } }
        Button("Abort") { run { try await model.abort() } }.disabled(!model.isRunning)
      }
      if let id = model.sessionID {
        Text("Session \(id.value)").font(.caption).textSelection(.enabled)
      }
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 16) {
          ForEach(model.entries) { entry in
            switch entry.content {
            case .text(let author, let markdown, let failed):
              VStack(alignment: .leading) {
                Text(author == .learner ? "You" : "Tutor").font(.headline)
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
          if model.writingQuestion { Text("Writing a question…") }
        }
      }
      if let error = model.error { Text(error).foregroundStyle(.red) }
      if model.hasPendingCommand {
        Button("Retry the same command") { run { try await model.retryPending() } }
          .disabled(model.isSubmitting)
      }
      if model.continuation != nil {
        Button("Continue interrupted turn") { run { try await model.continueInterrupted() } }
          .disabled(!model.canContinue)
      }
      HStack {
        TextField("Message the tutor", text: $model.draft, axis: .vertical)
          .lineLimit(1...6)
        Button("Send") { run { try await model.send(model.draft) } }
          .disabled(
            !model.canSend || model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
          )
      }
    }
    .padding()
    .onDisappear {
      actionTask?.cancel()
      model.close()
    }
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
