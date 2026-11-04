import Connection
import Session
import SwiftUI

struct SessionWindow: View {
  @State private var model: SessionModel?
  @State private var connection: BackendConnection?
  @State private var lab = "cache-stampede"
  @State private var session = ""
  @State private var recall = false
  @State private var error: String?
  @State private var busy = false
  @State private var createID = UUID()
  @State private var createRequest: CreateRequest?
  @State private var actionTask: Task<Void, Never>?
  @SceneStorage("lastSession") private var lastSession = ""

  private struct CreateRequest {
    let lab: String
    let recall: Bool
    let id: UUID
  }

  var body: some View {
    VStack(alignment: .leading) {
      HStack {
        TextField("Lab", text: $lab)
        Toggle("Free recall", isOn: $recall)
        Button(createRequest == nil ? "Create session" : "Retry creation", action: create)
        TextField("Session ID", text: $session)
        Button("Open session", action: open)
      }
      .disabled(busy || connection == nil)
      .padding()
      if let error { Text(error).foregroundStyle(.red).padding(.horizontal) }
      if let model { SessionView(model: model) }
    }
    .task { await configure() }
    .onDisappear {
      actionTask?.cancel()
      model?.close()
    }
  }

  private func configure() async {
    let environment = ProcessInfo.processInfo.environment
    guard let token = environment["LH_TOKEN"], !token.isEmpty,
          let url = URL(string: environment["LH_BASE_URL"] ?? ""),
          url.scheme == "http", url.host == "127.0.0.1"
    else {
      error = "Launch with just app to connect to the local faux backend."
      return
    }
    let backend = BackendConnection(address: BackendAddress(url: url, bearer: token))
    do {
      try await backend.awaitReadiness()
      connection = backend
      model = SessionModel(connection: backend)
      session = lastSession
    } catch {
      self.error = "Backend is not ready."
    }
  }

  private func create() {
    guard let connection, let model else { return }
    let request = createRequest ?? CreateRequest(lab: lab, recall: recall, id: createID)
    createRequest = request
    busy = true
    actionTask = Task {
      defer { busy = false }
      do {
        let id = try await connection.create(
          lab: request.lab, recall: request.recall, createID: request.id
        )
        createRequest = nil
        createID = UUID()
        session = id.value
        lastSession = id.value
        try await model.open(id)
        error = nil
      } catch {
        switch error {
        case ConnectionFailure.invalid, ConnectionFailure.missing, ConnectionFailure.conflict:
          createRequest = nil
          createID = UUID()
        default: break
        }
        self.error = String(describing: error)
      }
    }
  }

  private func open() {
    guard let model else { return }
    let id = SessionID(session)
    busy = true
    actionTask = Task {
      defer { busy = false }
      do {
        try await model.open(id)
        lastSession = id.value
        error = nil
      } catch { self.error = String(describing: error) }
    }
  }
}
