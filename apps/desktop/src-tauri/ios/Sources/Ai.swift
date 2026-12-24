import FoundationModels
import UIKit

/// Apple Intelligence, the AI that newer iPhones bring along. What the answers mean is in packages/core/src/ai/device.ts.
enum Ai {
  struct Look: Encodable {
    let state: String
    let isAwake: Bool
  }

  struct Question: Decodable {
    let system: String
    let text: String
  }

  struct Answer: Encodable {
    var text: String?
    var problem: String?
    var detail: String?
  }

  @MainActor
  static func look() -> Look {
    Look(state: state(), isAwake: isAwake())
  }

  private static func state() -> String {
    guard #available(iOS 26.0, *) else { return "old" }
    switch SystemLanguageModel.default.availability {
    case .available: return "ready"
    case .unavailable(.deviceNotEligible): return "never"
    case .unavailable(.appleIntelligenceNotEnabled): return "off"
    default: return "later"
    }
  }

  static func ask(_ question: Question) async -> Answer {
    guard #available(iOS 26.0, *) else { return Answer(problem: "gone") }
    // News tell of crime and war. This way the iPhone refuses only what is worse than that.
    let model = SystemLanguageModel(guardrails: .permissiveContentTransformations)
    let session = LanguageModelSession(model: model, instructions: question.system)
    let before = await timesAway()
    do {
      // Without a limit of its own, because the iPhone would not say that it cut the answer off.
      let answer = try await session.respond(
        to: question.text, options: GenerationOptions(temperature: 0.2))
      return Answer(text: answer.content)
    } catch {
      let detail = String(describing: error)
      let isHere = await isAwake()
      let after = await timesAway()
      return Answer(
        problem: isHere && after == before ? problem(in: detail) : "asleep", detail: detail)
    }
  }

  /// iOS 27 has new types for the same problems. Their names have stayed alike.
  private static func problem(in detail: String) -> String {
    let words = [
      "guardrail": "refused", "refusal": "refused", "unsupportedLanguage": "refused",
      "exceededContext": "long", "contextSize": "long",
      "rateLimited": "busy", "concurrent": "busy", "timeout": "busy",
      "assetsUnavailable": "gone",
    ]
    return words.first { detail.localizedCaseInsensitiveContains($0.key) }?.value ?? "failed"
  }

  /// How often the app has left the screen. What broke off in the meantime is no failure.
  @MainActor
  private static func timesAway() -> Int {
    _ = watch
    return away
  }

  @MainActor private static var away = 0
  @MainActor private static let watch = NotificationCenter.default.addObserver(
    forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
  ) { _ in MainActor.assumeIsolated { away += 1 } }

  @MainActor
  private static func isAwake() -> Bool {
    UIApplication.shared.applicationState == .active
  }
}
