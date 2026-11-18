import AppKit
import ShortcutKit
import SwiftUI

/// The draft belongs to one expanded row, never to the shared preference store.
struct ShortcutsSettingsEditor: View {
  private enum Control: Hashable { case slot, clear, restore, cancel, use }
  private enum Mutation { case apply, clear, restore }

  @State private var draft: ShortcutSettingsDraft
  @State private var heldKeys: [String] = []
  @State private var captureFocused = false
  @FocusState private var focus: Control?
  private let store: ShortcutStore
  private let close: (Bool) -> Void

  init(action: ShortcutAction, store: ShortcutStore, close: @escaping (Bool) -> Void) {
    self.draft = ShortcutSettingsDraft(action: action)
    self.store = store
    self.close = close
  }

  var body: some View {
    let labels = store.slotLabels(draft.action)
    let chord = draft.current(in: store)
    let customized = store.isCustomized(draft.action, slot: draft.slot)
    let problem = draft.problem(in: store)

    VStack(alignment: .leading, spacing: 8) {
      Text(draft.action.settingsDescription)
        .fixedSize(horizontal: false, vertical: true)
        .foregroundStyle(.secondary)
        .padding(.bottom, 2)
      if labels.count > 1 {
        Picker("Binding to edit", selection: $draft.slot) {
          ForEach(labels.indices, id: \.self) { slot in
            Text("\(labels[slot]) · \(store.chord(draft.action, slot: slot)?.display ?? "Not set")")
              .tag(slot)
          }
        }
        .pickerStyle(.menu)
        .labelsHidden()
        .focused($focus, equals: .slot)
      }
      capture
      Text(problem ?? draft.hint)
        .foregroundStyle(problem == nil
          ? Color.secondary
          : Color(nsColor: .systemOrange).mix(with: .primary, by: 0.45))
        .fontWeight(problem == nil ? .regular : .semibold)
        .fixedSize(horizontal: false, vertical: true)
      HStack(spacing: 6) {
        Button("Clear") { save(.clear) }
          .focused($focus, equals: .clear)
          .disabled(chord == nil)
        if customized {
          Button("Restore Default") { save(.restore) }
            .focused($focus, equals: .restore)
        }
        Spacer(minLength: 2)
        Button("Cancel") { close(true) }
          .focused($focus, equals: .cancel)
        Button("Use Shortcut") { save(.apply) }
          .buttonStyle(.borderedProminent)
          .focused($focus, equals: .use)
          .disabled(!draft.canApply(in: store))
      }
      .controlSize(.regular)
      .padding(.top, 4)
    }
    .font(.system(size: 12))
    .padding(.horizontal, 2)
    .onChange(of: draft.slot) {
      draft.resetCandidate()
      heldKeys = []
    }
    .onChange(of: focus) { previous, current in
      // Traversal can leave the editor via a SwiftUI control, with no AppKit resign callback.
      if previous != nil, current == nil, !captureFocused { close(false) }
    }
    .onExitCommand { close(true) }
  }

  private var capture: some View {
    let keys = heldKeys.isEmpty ? draft.keycaps : heldKeys
    let shape = RoundedRectangle(cornerRadius: 7)
    return Group {
      if keys.isEmpty {
        Text("Press new keys")
          .font(.system(size: 13, weight: .medium))
          .foregroundStyle(.secondary)
      } else {
        HStack(spacing: 5) {
          ForEach(Array(keys.enumerated()), id: \.offset) { _, key in
            Text(key)
              .font(.system(size: 17, weight: .medium))
              .padding(.horizontal, 7)
              .frame(minWidth: 31, minHeight: 31)
              .background(.background, in: .rect(cornerRadius: 5))
              .overlay {
                RoundedRectangle(cornerRadius: 5).strokeBorder(.quaternary)
              }
          }
        }
      }
    }
    .frame(maxWidth: .infinity, minHeight: 60)
    .accessibilityHidden(true)
    .background(Color(nsColor: .windowBackgroundColor), in: shape)
    .overlay {
      shape.strokeBorder(captureFocused ? Color.accentColor : Color.secondary.opacity(0.4),
                         lineWidth: captureFocused ? 1.5 : 1)
        .allowsHitTesting(false)
    }
    .overlay {
      ShortcutCaptureControl(
        onCapture: record,
        onFocus: { isFocused in
          captureFocused = isFocused
          if !isFocused {
            heldKeys = []
            // The slot picker and action buttons are inside the editor, not a blur.
            if focus == nil { close(false) }
          }
        },
        onTab: moveFromCapture,
        onWindowBlur: { close(false) }
      )
      .id(draft.slot)
    }
  }

  private func moveFromCapture(_ backwards: Bool) {
    if backwards {
      focus = store.slotLabels(draft.action).count > 1 ? .slot : .cancel
    } else if draft.current(in: store) != nil {
      focus = .clear
    } else if store.isCustomized(draft.action, slot: draft.slot) {
      focus = .restore
    } else {
      focus = .cancel
    }
  }

  private func record(_ input: ShortcutCaptureView.Input) {
    switch input {
    case .chord(let chord):
      heldKeys = []
      draft.record(chord)
    case .unsupported:
      heldKeys = []
      draft.rejectInput()
    case .modifiers(let keys): heldKeys = keys
    case .cancel: close(true)
    case .clear: if draft.current(in: store) != nil { save(.clear) }
    }
  }

  private func save(_ mutation: Mutation) {
    let accepted = switch mutation {
    case .apply: draft.apply(to: store)
    case .clear: draft.clear(in: store)
    case .restore: draft.restore(in: store)
    }
    if accepted { close(true) }
  }
}
