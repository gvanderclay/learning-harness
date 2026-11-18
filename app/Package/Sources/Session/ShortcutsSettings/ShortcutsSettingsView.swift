import ShortcutKit
import SwiftUI

/// Local app preferences. The same store supplies current values to the command and input surfaces.
@MainActor
public struct ShortcutsSettingsView: View {
  private let store: ShortcutStore
  @State private var editing: ShortcutAction?
  @FocusState private var focusedRow: ShortcutAction?

  public init(store: ShortcutStore = .shared) {
    self.store = store
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      VStack(alignment: .leading, spacing: 8) {
        HStack(spacing: 9) {
          Image(systemName: "keyboard").foregroundStyle(.secondary)
          Text("Shortcuts").fontWeight(.semibold)
        }
        .font(.system(size: 19))
        .accessibilityAddTraits(.isHeader)

        Text("Choose a command to record a shortcut.")
          .font(.system(size: 12))
          .foregroundStyle(.secondary)
      }
      .padding(.horizontal, 22)
      .padding(.top, 22)
      .padding(.bottom, 3)

      Form {
        section("Window", actions: [.toggleSidebar, .newLearning, .openSettings])
        section("Current session", actions: [.reload, .stop])
        section("Messages & answers", actions: [.send, .submitAnswer, .openCheck, .newline])
        section("Diagram", actions: [.closeDiagram])
      }
      .formStyle(.grouped)
    }
    .frame(minWidth: 420, idealWidth: 520, maxWidth: 520)
    .frame(height: 620)
    .background(Color(nsColor: .windowBackgroundColor))
    .onDisappear { editing = nil }
  }

  private func section(_ title: String, actions: [ShortcutAction]) -> some View {
    Section(title) {
      ForEach(actions, id: \.self) { action in
        let selected = editing == action
        let value = store.chord(action)?.display
        Button {
          if selected {
            endEditing(action, restoreFocus: true)
          } else {
            editing = action
          }
        } label: {
          HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 3) {
              Text(action.title)
                .font(.system(size: 13, weight: selected ? .semibold : .regular))
                .foregroundStyle(.primary)
              if let scope = action.settingsScope {
                Text(scope)
                  .foregroundStyle(.secondary)
                  .font(.system(size: 11))
              }
            }
            Spacer(minLength: 0)
            Text(value ?? "Add shortcut…")
              .font(.system(size: 14, weight: .medium))
              .foregroundStyle(selected ? Color.accentColor : .secondary)
              .fixedSize()
          }
          // Grouped Form supplies the native row inset (listRowInsets is for List).
          .padding(.horizontal, 2)
          .frame(minHeight: 20)
          .contentShape(.rect)
          .background(selected ? Color.accentColor.opacity(0.12) : .clear,
                      in: .rect(cornerRadius: 4))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(action.title)
        .accessibilityValue(value ?? "Not set")
        .focused($focusedRow, equals: action)

        if selected {
          ShortcutsSettingsEditor(action: action, store: store) { restoreFocus in
            endEditing(action, restoreFocus: restoreFocus)
          }
        }
      }
    }
  }

  private func endEditing(_ action: ShortcutAction, restoreFocus: Bool) {
    guard editing == action else { return }
    editing = nil
    if restoreFocus { focusedRow = action }
  }
}

extension ShortcutAction {
  fileprivate var settingsScope: String? {
    switch self {
    case .send: "Goal, message or practice"
    case .submitAnswer: "Open check"
    case .openCheck: "Collapsed check"
    case .newline: "Multiline fields"
    case .closeDiagram: "Expanded diagram"
    default: nil
    }
  }

  var settingsDescription: String {
    switch self {
    case .toggleSidebar: "Shows or hides the sidebar in the active learning window."
    case .newLearning: "Opens a new learning window."
    case .openSettings: "Opens LearningHarness settings."
    case .reload: "Reloads the saved session in the active window."
    case .stop: "Stops the reply in the active session."
    case .send: "Starts from a goal, sends a message, or submits practice thinking."
    case .submitAnswer: "Submits the answer to the open check."
    case .openCheck: "Opens the check while you are writing in Thinking while reading."
    case .newline: "Inserts a line break in a multiline learner field."
    case .closeDiagram: "Adds an alternate for the expanded diagram. Esc always closes it."
    }
  }
}
