import Connection
import Questions
import SwiftUI

public struct ReviewBankView: View {
  @Bindable private var model: ReviewBankModel
  private let openSource: (SessionID) -> Void
  @State private var filter: Filter = .all
  @State private var action: Task<Void, Never>?
  @State private var suspension: ReviewBank.Item?
  @State private var reason = ""
  private enum Filter: String, CaseIterable { case all = "All saved", mistakes = "Mistakes" }

  public init(model: ReviewBankModel, openSource: @escaping (SessionID) -> Void) {
    self.model = model
    self.openSource = openSource
  }

  public var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 28) {
        VStack(alignment: .leading, spacing: 8) {
          Text("Review").font(.title2.weight(.medium))
          Text("Saved choice questions, across your learning sessions. These use the saved wording and answer, without rechecking sources. Recalling a known item is not a blind transfer test.")
            .foregroundStyle(.secondary)
          Picker("Saved questions", selection: $filter) {
            ForEach(Filter.allCases, id: \.self) { Text($0.rawValue).tag($0) }
          }
          .pickerStyle(.segmented)
          .fixedSize()
        }
        if let error = model.error {
          Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
            .textSelection(.enabled)
        }
        if model.pendingCommand != nil {
          Button("Reload and retry the same action") { run { await model.retry() } }
            .disabled(model.busy)
        }
        if let notice = model.notice { Text(notice).foregroundStyle(.secondary) }
        if let card = model.card {
          VStack(alignment: .leading, spacing: 16) {
            Text("Review attempt").font(.headline)
            if let section = card.documentSection(id: "review-result") {
              ConversationDocument(sections: [section]) { _, _ in }
              if let date = model.nextDue {
                Text("Saved. Next due \(date.formatted(date: .abbreviated, time: .shortened)).")
                  .foregroundStyle(.secondary)
              }
            } else {
              QuestionCardView(card: card) { await model.submit($0) }
                .disabled(model.busy || model.pendingCommand != nil)
                .id(card.id)
            }
          }
        }
        let visible = model.inbox.items.filter { filter == .all || $0.isMistake }
        if visible.isEmpty {
          ContentUnavailableView("No saved questions", systemImage: "bookmark",
                                 description: Text("Choose Review later on an answered choice diagnostic or check. Predictions, skips and recall are not saved here."))
        } else {
          let now = Date()
          itemSection("Due",
                      items: visible.filter { $0.suspensionReason == nil && $0.dueAt <= now },
                      now: now)
          itemSection("Upcoming",
                      items: visible.filter { $0.suspensionReason == nil && $0.dueAt > now },
                      now: now)
          itemSection("Suspended", items: visible.filter { $0.suspensionReason != nil }, now: now)
        }
      }
      .font(.system(size: 16))
      .frame(maxWidth: 980, alignment: .leading)
      .padding(.horizontal, 28).padding(.vertical, 32)
      .frame(maxWidth: .infinity, alignment: .top)
    }
    .background(Color(nsColor: .textBackgroundColor))
    .toolbar {
      ToolbarItem {
        Button("Reload Review", systemImage: "arrow.clockwise") { run { await model.load() } }
          .disabled(model.busy) }
    }
    .task { await model.load() }
    .onDisappear { action?.cancel() }
  }

  @ViewBuilder private func itemSection(_ title: String, items: [ReviewBank.Item],
                                        now: Date) -> some View {
    if !items.isEmpty {
      VStack(alignment: .leading, spacing: 16) {
        Text(title).font(.headline)
        ForEach(items) { item in
          VStack(alignment: .leading, spacing: 8) {
            Text(item.text).textSelection(.enabled)
            if let reason = item.suspensionReason {
              Text("Suspended: \(reason)").foregroundStyle(.secondary)
            } else {
              Text("Due \(item.dueAt.formatted(date: .abbreviated, time: .shortened))")
                .foregroundStyle(.secondary)
            }
            ViewThatFits(in: .horizontal) {
              HStack { itemActions(item, now: now) }
              VStack(alignment: .leading) { itemActions(item, now: now) }
            }
            if suspension?.id == item.id {
              VStack(alignment: .leading, spacing: 8) {
                TextField("Why suspend this question?", text: $reason)
                  .textFieldStyle(.roundedBorder)
                Text("This stops future review; it does not change your original answer or claim the key was wrong.")
                  .font(.callout).foregroundStyle(.secondary)
                HStack {
                  Button("Suspend question") {
                    let savedReason = reason
                    run {
                      await model.suspend(item, reason: savedReason)
                      if model.error == nil { suspension = nil; reason = "" }
                    }
                  }
                  .disabled(reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || model
                    .busy || model.pendingCommand != nil)
                  Button("Cancel") { suspension = nil; reason = "" }
                }
              }
            }
          }
          Divider()
        }
      }
    }
  }

  @ViewBuilder private func itemActions(_ item: ReviewBank.Item, now: Date) -> some View {
    Button("Open source session") { openSource(item.sessionID) }
      .help("The source session shows the original completed answer.")
    if item.suspensionReason == nil {
      Button(model.inbox.pending
        .contains(where: { $0.itemID == item.id }) ? "Resume attempt" : "Review question") {
          run { await model.start(item) }
        }
        .disabled(item.dueAt > now || model.busy || model.pendingCommand != nil)
      Button("Suspend…") { suspension = item; reason = "" }
        .disabled(model.busy || model.pendingCommand != nil)
    }
  }

  private func run(_ operation: @escaping @MainActor () async -> Void) {
    guard !model.busy else { return }
    action = Task { await operation() }
  }
}
