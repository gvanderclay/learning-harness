import Connection
import Foundation

/// Models surface wording lives here so the approved brief can evolve without layout edits.
public enum ModelsSettingsCopy {
  public static let models = "Models"
  public static let files = "Files"
  static let model = "Model"
  static let thinking = "Thinking"
  static let sameAsTutor = "Same as tutor"
  static let showAll = "Show all models"
  static let showAllDetail = "Lists all compatible models in the app’s catalog, not just the recommended ones."
  static let refreshModels = "Refresh models"
  static let refreshingModels = "Checking for models…"
  static let refreshUnchanged = "No catalog changes."
  static let refreshUpdated = "Model details updated."
  static let refreshFailure = "Couldn’t refresh models. Try again."
  static let providers = "Providers"
  static let chatGPT = "ChatGPT"
  static let mistral = "Mistral"
  static let claudeCode = "Claude Code"
  static let claudeCodeUnchecked = "Version could not be checked."
  static let claudeCodeHelp = "Install and sign in to Claude Code in Terminal, outside this app, then reopen Settings. The app does not check sign-in."
  static let cliBilling = "Claude Code decides what is charged, from the sign-in set up in Claude Code itself. This app shows no price for it."
  static let signedIn = "Signed in"
  static let signedOut = "Not signed in"
  static let signInHelp = "Run just login in Terminal, then reopen Settings."
  static let mistralAPIKey = "Mistral API key"
  static let apiKeyPrompt = "Paste API key"
  static let save = "Save"
  static let remove = "Remove"
  static let keySaved = "Key saved"
  static let keyDetail = "Keys stay on this Mac and are never shown again. The key is checked the first time the tutor uses it."
  static let getKey = "Get a Mistral API key"
  static let keyURL = URL(string: "https://console.mistral.ai")!
  static let loading = "Loading models…"
  static let saving = "Saving…"
  static let tryAgain = "Try Again"
  static let reset = "Reset to Defaults"
  static let planBilling = "Uses your ChatGPT plan."
  static let unknownFailure = "Models could not be loaded or saved. Try again."
  static let authorizationFailure = "The app is not authorized with the backend. Relaunch it."

  struct RefreshStatus: Equatable {
    let message: String
    let warning: Bool
  }

  static func catalogStatus(_ result: ModelCatalogRefresh) -> RefreshStatus? {
    let failed = result.providers.filter { $0.status == .failed }
      .map { $0.id == "mistral" ? mistral : chatGPT }
    let added = result.providers.reduce(0) { $0 + $1.added }
    let update: String? = if added == 1 {
      "1 new model. See Show all models."
    } else if added > 1 {
      "\(added) new models. See Show all models."
    } else if result.providers.contains(where: { $0.status == .updated }) {
      refreshUpdated
    } else {
      nil
    }
    if !failed.isEmpty {
      let failure = "Couldn’t refresh \(failed.joined(separator: " and ")). Kept the previous models."
      return .init(
        message: [update, failure].compactMap { $0 }.joined(separator: " "),
        warning: true
      )
    }
    if let update { return .init(message: update, warning: false) }
    guard result.providers.contains(where: { $0.status == .unchanged }) else { return nil }
    return .init(message: refreshUnchanged, warning: false)
  }

  static func title(_ task: ModelsSettingsModel.TaskKind) -> String {
    switch task {
    case .tutor: "Tutor"
    case .checker: "Question checker"
    case .reading: "Reading and figures"
    }
  }
  static func modelLabel(_ task: ModelsSettingsModel.TaskKind) -> String { "\(title(task)) model" }
  static func thinkingControlLabel(_ task: ModelsSettingsModel
    .TaskKind) -> String { "\(title(task)) thinking" }
  static func detail(_ task: ModelsSettingsModel.TaskKind) -> String {
    switch task {
    case .tutor: "Asks the assessment questions, plans and teaches, and summarizes long sessions."
    case .checker: "Checks each assessment question and its answer before you see it. A faster model means a shorter wait; a weaker one lets more flawed questions through."
    case .reading: "Reads PDFs for the tutor and draws figures. Only models that can read images are listed."
    }
  }
  static func unavailableHeader(_ provider: String) -> String {
    if provider == "claude-code" { return "Claude Code — check installation below" }
    return provider == "mistral" ? "Mistral — add an API key below" : "ChatGPT — not signed in"
  }
  static func unavailableWarning(_ provider: String) -> String {
    if provider ==
      "claude-code" {
      return "Claude Code is unavailable. Check its installation in Terminal, or choose another model."
    }
    return provider == "mistral"
      ? "Mistral has no API key. Add one below, or choose another model."
      : "ChatGPT isn't signed in. Run just login in Terminal, or choose another model."
  }
  static func thinkingLabel(_ level: String, isDefault: Bool) -> String {
    let title = level == "xhigh" ? "Extra high" : level.capitalized
    return isDefault ? "\(title) (default)" : title
  }
  static func perUseBilling(input: Double, output: Double, locale: Locale) -> String {
    let format = FloatingPointFormatStyle<Double>.Currency(code: "USD").locale(locale)
    return "Billed by Mistral per use: \(input.formatted(format)) per million tokens in, \(output.formatted(format)) out."
  }
}
