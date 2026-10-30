import SwiftUI

/// The spike's window: transcript, input field, status line.
public struct ChatView: View {
  @Bindable var model: ChatModel

  public init(model: ChatModel) {
    self.model = model
  }

  public var body: some View {
    VStack(spacing: 0) {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 12) {
          ForEach(model.entries) { entry in
            if let card = entry.quiz {
              QuizCardView(card: card) { Task { await model.submit(card) } }
            } else {
              Text(entry.text)
                .textSelection(.enabled)
                .padding(10)
                .frame(
                  maxWidth: .infinity, alignment: entry.role == .learner ? .trailing : .leading
                )
                .background(
                  entry.role == .learner
                    ? Color.accentColor.opacity(0.15) : Color.secondary.opacity(0.1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 8))
            }
          }
        }
        .padding()
      }
      Divider()
      HStack {
        TextField("Message", text: $model.draft)
          .textFieldStyle(.roundedBorder)
          .onSubmit { Task { await model.send() } }
        Button("Send") { Task { await model.send() } }
          .disabled(model.isStreaming || model.draft.isEmpty || model.hasOpenQuiz)
      }
      .padding()
      Text("\(model.status) · \(model.deltaCount) deltas · session \(model.sessionId)")
        .font(.caption)
        .foregroundStyle(.secondary)
        .padding(.bottom, 6)
    }
    .frame(minWidth: 480, minHeight: 360)
    .task { await model.listen() }
  }
}
