import Connection
import SwiftUI
import UniformTypeIdentifiers

/// Settings › Allowed folders: the only places the tutor's read-only file tools may look.
public struct AllowedFoldersView: View {
  @Bindable var model: AllowedFoldersModel
  private let pdfModel: PdfModelModel?
  @State private var choosing = false
  @State private var loadingShown = false
  private let delayLoading: @MainActor (Duration) async throws -> Void

  public init(model: AllowedFoldersModel, pdfModel: PdfModelModel? = nil) {
    self.init(model: model, pdfModel: pdfModel, delayLoading: { try await Task.sleep(for: $0) })
  }

  init(model: AllowedFoldersModel, pdfModel: PdfModelModel? = nil,
       delayLoading: @escaping @MainActor (Duration) async throws -> Void) {
    self.model = model
    self.pdfModel = pdfModel
    self.delayLoading = delayLoading
  }

  public var body: some View {
    Form {
      Section {
        if let problem = model.folders?.problem {
          Label(problem, systemImage: "exclamationmark.triangle")
            .foregroundStyle(.red)
          Button("Clear Allowed Folders") { Task { await model.reset() } }
        } else if let folders = model.folders?.folders {
          if folders.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
              Label("No folders allowed", systemImage: "folder")
              Text(
                "The tutor can't read any of your files yet. Use Add Folder… to allow one."
              )
              .foregroundStyle(.secondary)
            }
          }
          ForEach(folders) { folder in
            row(folder)
          }
        }
        if let error = model.error {
          Label(error, systemImage: "exclamationmark.triangle")
            .foregroundStyle(.red)
        }
        HStack {
          if model.busy && loadingShown {
            ProgressView(model.loadingMessage)
              .controlSize(.small)
          }
          Spacer()
          if model.folders == nil, model.error != nil {
            Button("Try Again") { Task { await model.load() } }
          }
          Button("Add Folder…") { choosing = true }
            .disabled(model.folders == nil)
        }
      } header: {
        Text("Allowed folders")
      } footer: {
        Text(
          """
          The tutor can list, search and read text files and PDFs in these folders when it helps you \
          learn. It cannot change them. What it reads is sent to your model provider. \
          Credentials, .env files and this app's own data stay closed even inside an allowed folder.
          """
        )
        .foregroundStyle(.secondary)
      }
      .disabled(model.busy)
      if let pdfModel { PdfModelSection(model: pdfModel) }
    }
    .formStyle(.grouped)
    .frame(minWidth: 420, idealWidth: 520, maxWidth: 520)
    .fixedSize(horizontal: false, vertical: true)
    .fileImporter(
      isPresented: $choosing, allowedContentTypes: [.folder], allowsMultipleSelection: true
    ) { result in
      guard case .success(let urls) = result else { return }
      Task { await model.add(urls) }
    }
    .task { await model.load() }
    .task(id: model.busy) {
      loadingShown = false
      guard model.busy else { return }
      try? await delayLoading(.milliseconds(500))
      if !Task.isCancelled { loadingShown = true }
    }
  }

  private func row(_ folder: AllowedFolders.Folder) -> some View {
    HStack {
      Label {
        VStack(alignment: .leading, spacing: 2) {
          Text((folder.path as NSString).abbreviatingWithTildeInPath)
            .lineLimit(1)
            .truncationMode(.middle)
            .help(folder.path)
          if let note = Self.note(folder.status) {
            Text(note).font(.caption).foregroundStyle(.secondary)
          }
        }
      } icon: {
        Image(systemName: Self.icon(folder.status))
      }
      Spacer()
      Button("Remove", systemImage: "minus.circle") {
        Task { await model.remove(folder.path) }
      }
      .labelStyle(.iconOnly)
      .buttonStyle(.borderless)
      .help("Remove this folder")
      .accessibilityLabel("Remove \(folder.path)")
    }
  }

  /// A protected folder is closed by design, not missing, so it gets a lock rather than a question.
  /// SF Symbols has no folder-with-lock symbol; an unknown name renders blank.
  static func icon(_ status: AllowedFolders.Folder.Status) -> String {
    switch status {
    case .available: "folder"
    case .unavailable: "folder.badge.questionmark"
    case .protected: "lock"
    }
  }

  private static func note(_ status: AllowedFolders.Folder.Status) -> String? {
    switch status {
    case .available: nil
    case .unavailable: "Not found or not readable right now."
    case .protected: "A protected location. The tutor can't read it even when allowed."
    }
  }
}
