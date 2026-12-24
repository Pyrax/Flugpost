import Foundation
import WebKit

/// The page of the app, for everything that has to tell it something.
@MainActor
enum Page {
  static weak var view: WKWebView?

  /// Sends an event to the page. Plugins are frames inside of it and hear nothing. Answers with false when nobody was
  /// there to take it, because the page still loads, for example.
  static func tell(_ event: String, _ detail: String = "", isTaken: @escaping (Bool) -> Void = { _ in }) {
    guard let view else { return isTaken(false) }
    let quoted = (try? JSONEncoder().encode(detail)).map { String(decoding: $0, as: UTF8.self) } ?? "''"
    let script = "dispatchEvent(new CustomEvent('\(event)', { detail: \(quoted), cancelable: true }))"
    // The page says that it took the event the way a page always does, by preventing what would come next.
    view.evaluateJavaScript(script) { answer, _ in isTaken(answer as? Bool == false) }
  }
}
