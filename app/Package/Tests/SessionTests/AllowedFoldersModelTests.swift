import AppKit
import Connection
import Foundation
import Testing
@testable import Session

private actor FolderBackend {
  var saved: [String] = []
  var saves: [[String]] = []
  var problem: String?
  var failSave = false

  func configure(saved: [String] = [], problem: String? = nil, failSave: Bool = false) {
    self.saved = saved
    self.problem = problem
    self.failSave = failSave
  }

  func load() -> AllowedFolders {
    AllowedFolders(folders: saved.map { .init(path: $0, status: .available) }, problem: problem)
  }

  func save(_ paths: [String]) throws -> AllowedFolders {
    saves.append(paths)
    if failSave { throw ConnectionFailure.invalid("Allowed folders must be absolute paths.") }
    // The backend drops trailing slashes and duplicates.
    var normalized: [String] = []
    for path in paths {
      let trimmed = path.count > 1 && path.hasSuffix("/") ? String(path.dropLast()) : path
      if !normalized.contains(trimmed) { normalized.append(trimmed) }
    }
    saved = normalized
    problem = nil
    return load()
  }
}

@MainActor
struct AllowedFoldersModelTests {
  private let backend = FolderBackend()

  private func model() -> AllowedFoldersModel {
    let backend = backend
    return AllowedFoldersModel(transport: .init(
      load: { await backend.load() },
      save: { try await backend.save($0) }
    ))
  }

  @Test func addKeepsTheSavedListAndSkipsFoldersAlreadyAllowed() async throws {
    await backend.configure(saved: ["/Users/me/notes"])
    let model = model()
    await model.load()
    await model.add([URL(filePath: "/Users/me/notes/", directoryHint: .isDirectory),
                     URL(filePath: "/Users/me/code/", directoryHint: .isDirectory)])
    #expect(await backend.saves == [["/Users/me/notes", "/Users/me/code/"]])
    #expect(model.folders?.folders.map(\.path) == ["/Users/me/notes", "/Users/me/code"])
    await model.add([URL(filePath: "/Users/me/code/", directoryHint: .isDirectory)])
    #expect(await backend.saves.count == 1, "nothing new to save")
  }

  @Test func removeSavesTheListWithoutThatFolder() async {
    await backend.configure(saved: ["/a", "/b"])
    let model = model()
    await model.load()
    await model.remove("/a")
    #expect(await backend.saves == [["/b"]])
    #expect(model.folders?.folders.map(\.path) == ["/b"])
  }

  @Test func nothingIsSavedBeforeTheListLoads() async {
    let model = model()
    await model.add([URL(filePath: "/a", directoryHint: .isDirectory)])
    await model.remove("/a")
    #expect(await backend.saves.isEmpty)
  }

  @Test func aRefusedSaveKeepsTheLastSavedListAndExplains() async {
    await backend.configure(saved: ["/a"], failSave: true)
    let model = model()
    await model.load()
    await model.remove("/a")
    #expect(model.folders?.folders.map(\.path) == ["/a"])
    #expect(model.error == "Allowed folders must be absolute paths.")
  }

  @Test func anUnreadableListCanBeClearedOrReplaced() async {
    await backend.configure(problem: "File-access configuration cannot be read reliably.")
    let model = model()
    await model.load()
    #expect(model.folders?.problem != nil)
    await model.reset()
    #expect(await backend.saves == [[]])
    #expect(model.folders == AllowedFolders(folders: []))
  }

  /// An unknown SF Symbol name compiles and renders blank, so check each one exists.
  @Test(arguments: [
    AllowedFolders.Folder.Status.available, .unavailable, .protected,
  ])
  @MainActor
  func everyFolderStatusHasARealIcon(status: AllowedFolders.Folder.Status) {
    let name = AllowedFoldersView.icon(status)
    #expect(NSImage(systemSymbolName: name, accessibilityDescription: nil) != nil, "\(name)")
  }
}
