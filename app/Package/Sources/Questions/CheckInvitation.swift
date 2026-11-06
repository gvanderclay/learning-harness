import SwiftUI

/// The collapsed check's invitation, copied from LearnHarness `713377f`
/// (`components/question-dock.tsx` `QuestionDockBar`, `components/reading-thinking.tsx`).
enum CheckInvitation {
  /// A one-line plain-text teaser: unwrap math and flatten common LaTeX, as upstream
  /// `teaserText` does. Markdown stays as written; the line truncates where it is shown.
  /// Upstream first runs `repairMathForDisplay`, its repair for model escaping; that
  /// repair is not ported, so the teaser works on the saved question text as is.
  static func teaser(_ question: String) -> String {
    var text = question
    for (pattern, template) in [
      (#"\\\(([\s\S]*?)\\\)"#, "$1"), // \(...\) inline math
      (#"\\\[([\s\S]*?)\\\]"#, "$1"), // \[...\] display math
      (#"\$\$?([^$]*)\$\$?"#, "$1"), // $...$ / $$...$$ math
      (#"\\frac\{([^{}]*)\}\{([^{}]*)\}"#, "$1/$2"),
      (#"\\([a-zA-Z]+)"#, "$1"),
      (#"[{}]"#, ""),
      (#"\s+"#, " "),
    ] {
      text = text.replacingOccurrences(of: pattern, with: template, options: .regularExpression)
    }
    return text.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  /// Return in the reading field opens a waiting check; Shift-Return stays a newline.
  /// Command- or Control-Return also opens, as upstream's universal submit chord does.
  static func returnOpensCheck(_ modifiers: EventModifiers) -> Bool {
    !modifiers.contains(.shift) || modifiers.contains(.command) || modifiers.contains(.control)
  }
}
