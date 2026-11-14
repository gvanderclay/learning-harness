/// Only these backend-authored, non-secret settings failures may replace generic reply
/// failure copy. Do not surface arbitrary provider/transport error descriptions here.
enum ReplyFailureMessage {
  static let generic = "The tutor could not finish the reply. Your saved input is kept."
  private static let settingsMessages: Set<String> = [
    "Mistral credentials are unavailable. Open Models in Settings and save a Mistral API key, then retry the reply.",
    "ChatGPT credentials are unavailable. Open Models in Settings and run just login, then retry the reply.",
    "Model settings cannot be read reliably. Open Models in Settings and save valid choices before trying again."
  ]

  static func settings(_ message: String) -> String? {
    settingsMessages.contains(message) ? message : nil
  }
}
