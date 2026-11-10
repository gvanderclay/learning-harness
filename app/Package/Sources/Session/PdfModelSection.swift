import Connection
import SwiftUI

/// A sibling of Allowed folders, deliberately outside that section's busy scope.
struct PdfModelSection: View {
  @Bindable var model: PdfModelModel
  @State private var action: Task<Void, Never>?
  @State private var observationRestart = 0
  static let disclosure = "Download EmbeddingGemma 2, about 310 MB, to search PDFs by meaning on this Mac. Indexing stays local. PDF excerpts and rendered pages used by the reader are sent to your selected model provider. PDFs can still be read without this download."

  var body: some View {
    Section("PDF search by meaning") {
      Text(Self.disclosure).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      if let error = model.error ?? model.status?.error {
        Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.secondary)
      }
      if model.status == nil && model.error == nil {
        ProgressView("Verifying model…").controlSize(.small)
      } else if model.uncertain || model.error != nil || model.status == nil {
        Button("Check Status", action: checkStatus)
          .disabled(model.busy)
      } else if model.status?.state == .ready {
        Label("Downloaded", systemImage: "checkmark")
      } else if model.status?.pending == true {
        HStack {
          ProgressView(model.status?
            .state == .verifying ? "Verifying model…" : "Downloading model…")
            .controlSize(.small)
          Spacer()
          if model.status?.operationID != nil {
            Button("Cancel Download") { run { await model.cancel() } }
              .disabled(model.busy)
          }
        }
      } else {
        if model.status?
          .state == .cancelled { Text("Download cancelled.").foregroundStyle(.secondary) }
        Button(model.status?.state == .missing ? "Download Model" : "Try Again") {
          run { await model.download() }
        }
        .disabled(!model.canDownload)
      }
    }
    .task(id: "\(model.observationNeeded):\(observationRestart)") {
      await model.observe()
    }
    .onDisappear { action?.cancel(); action = nil }
  }

  private func checkStatus() {
    run {
      await model.load()
      // A failed observer has completed while pending stayed true. Explicit successful
      // reconciliation starts a new view-owned observer; GET errors never restart it.
      if model.error == nil && model.observationNeeded { observationRestart += 1 }
    }
  }

  private func run(_ operation: @escaping @MainActor () async -> Void) {
    action?.cancel()
    action = Task { await operation() }
  }
}
