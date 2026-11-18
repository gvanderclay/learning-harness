struct ShortcutSlot {
  let id: String
  let action: ShortcutAction
  let label: String
  let representative: ShortcutChord?
  /// A scope entry exists even when the slot has no default (the diagram alternate).
  let defaults: [ShortcutContext: [ShortcutChord]]

  var contexts: Dictionary<ShortcutContext, [ShortcutChord]>.Keys { defaults.keys }

  static let catalogue = Dictionary(uniqueKeysWithValues: ShortcutAction.allCases.map {
    ($0, makeSlots(for: $0))
  })

  static let all = ShortcutAction.allCases.flatMap { catalogue[$0] ?? [] }

  private static let returnChords = (0..<16).map { bits in
    ShortcutChord(
      "return", command: bits & 1 != 0, option: bits & 2 != 0,
      shift: bits & 4 != 0, control: bits & 8 != 0
    )
  }

  private static func makeSlots(for action: ShortcutAction) -> [Self] {
    func slot(
      _ name: String, _ chord: ShortcutChord?, label: String = "Primary",
      in contexts: [ShortcutContext] = ShortcutContext.allCases,
      factory: ((ShortcutContext) -> [ShortcutChord])? = nil
    ) -> Self {
      Self(
        id: "\(action.rawValue).\(name)", action: action, label: label, representative: chord,
        defaults: Dictionary(uniqueKeysWithValues: contexts.map { context in
          (context, factory?(context) ?? chord.map { [$0] } ?? [])
        })
      )
    }

    switch action {
    case .toggleSidebar:
      return [slot("primary", ShortcutChord("s", command: true, control: true))]
    case .newLearning:
      return [slot("primary", ShortcutChord("n", command: true))]
    case .openSettings:
      return [slot("primary", ShortcutChord(",", command: true))]
    case .reload:
      return [slot("primary", ShortcutChord("r", command: true))]
    case .stop:
      return [slot("primary", ShortcutChord(".", command: true))]
    case .send:
      // Goal's native onSubmit took only plain Return; the composer explicitly handled
      // the whole non-Shift Return family. Both share the same preference slot.
      return [slot("primary", ShortcutChord("return"), in: [.goal, .composer]) { context in
        if context == .goal { return [ShortcutChord("return")] }
        return returnChords.filter { !$0.shift }
      }]
    case .newline:
      return [slot(
        "primary",
        ShortcutChord("return", shift: true),
        in: [.goal, .composer, .answer, .check]
      ) { context in
        let fullShiftFamily = context == .goal || context == .composer
        return returnChords.filter { $0.shift && (fullShiftFamily || (!$0.command && !$0.control)) }
      }]
    case .closeDiagram:
      return [slot("alternate", nil, label: "Alternate", in: [.diagram])]
    case .submitAnswer, .openCheck:
      let contexts: [ShortcutContext] = action == .submitAnswer ? [.answer, .other] : [.check]
      // Families partition Return. Command takes precedence if Command and Control are both
      // held, so replacing or clearing one slot never leaves a duplicate factory match.
      var slots = [
        slot("primary", ShortcutChord("return"), in: contexts) { context in
          returnChords.filter {
            !$0.shift && !$0.command && !$0.control && (context != .answer || !$0.option)
          }
        },
        slot("command", ShortcutChord("return", command: true), label: "Command alternate",
             in: contexts) { _ in
          returnChords.filter { $0.command && !$0.shift }
        },
        slot("control", ShortcutChord("return", control: true), label: "Control alternate",
             in: contexts) { _ in
          returnChords.filter { !$0.command && $0.control && !$0.shift }
        },
        slot("shiftCommand", ShortcutChord("return", command: true, shift: true),
             label: "Shift-Command alternate", in: contexts) { _ in
          returnChords.filter { $0.command && $0.shift }
        },
        slot("shiftControl", ShortcutChord("return", shift: true, control: true),
             label: "Shift-Control alternate", in: contexts) { _ in
          returnChords.filter { !$0.command && $0.control && $0.shift }
        },
      ]
      if action == .submitAnswer {
        slots.append(
          slot("otherShift", ShortcutChord("return", shift: true),
               label: "Single-line Other only", in: [.other]) { _ in
            returnChords.filter { $0.shift && !$0.command && !$0.control }
          }
        )
      }
      return slots
    }
  }
}
