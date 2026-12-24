import Foundation

/// Where someone wants to go who opened the app from a notification or a link. The same on Android is in Arrival.kt.
@MainActor
enum Arrival {
  /// It stays here until the page has taken it.
  private static var path = ""

  /// "add:" and the address of a website, or "flugpost://connect" with a server.
  static func of(_ address: String) -> String {
    address.hasPrefix("flugpost:") ? address : "add:\(address)"
  }

  static func tell(_ next: String) {
    if next.isEmpty { return }
    path = next
    // A page that still loads asks for the path by itself.
    Page.tell("arrival", next) { isTaken in
      if isTaken, path == next { path = "" }
    }
  }

  static func take() -> String {
    defer { path = "" }
    return path
  }
}
