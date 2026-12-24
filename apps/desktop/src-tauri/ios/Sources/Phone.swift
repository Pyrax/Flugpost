import Tauri
import UIKit

/// What an iPhone does for the page, see apps/web/src/client/phone.ts. The same on Android is in Phone.kt.
class Phone: Plugin {
  private struct Link: Decodable {
    let address: String
  }

  private struct Wish: Decodable {
    let on: Bool
  }

  private struct File: Decodable {
    let name: String
    let text: String
  }

  /// Answers with false when no app on this iPhone knows such an address.
  @objc public func openLink(_ invoke: Invoke) throws {
    let link = try invoke.parseArgs(Link.self)
    guard let url = URL(string: link.address),
      ["http", "https", "mailto", "obsidian"].contains(url.scheme?.lowercased())
    else { return invoke.resolve(false) }
    DispatchQueue.main.async {
      UIApplication.shared.open(url) { invoke.resolve($0) }
    }
  }

  /// The person chooses where the file goes.
  @objc public func saveFile(_ invoke: Invoke) throws {
    let file = try invoke.parseArgs(File.self)
    let name = file.name.replacingOccurrences(of: "/", with: "-")
    let copy = FileManager.default.temporaryDirectory.appendingPathComponent(name)
    try file.text.write(to: copy, atomically: true, encoding: .utf8)
    DispatchQueue.main.async {
      let picker = UIDocumentPickerViewController(forExporting: [copy], asCopy: true)
      self.manager.viewController?.present(picker, animated: true)
      invoke.resolve()
    }
  }

  /// While someone waits for the AI, because it stops when the screen goes dark.
  @objc public func stayAwake(_ invoke: Invoke) throws {
    let wish = try invoke.parseArgs(Wish.self)
    DispatchQueue.main.async { UIApplication.shared.isIdleTimerDisabled = wish.on }
    invoke.resolve()
  }

  @objc public func aiLook(_ invoke: Invoke) {
    Task { @MainActor in invoke.resolve(Ai.look()) }
  }

  /// iPhones load their model by themselves.
  @objc public func aiLoad(_ invoke: Invoke) {
    invoke.resolve()
  }

  @objc public func aiAsk(_ invoke: Invoke) throws {
    let question = try invoke.parseArgs(Ai.Question.self)
    Task { invoke.resolve(await Ai.ask(question)) }
  }
}

@_cdecl("init_plugin_phone")
public func initPlugin() -> Plugin {
  Phone()
}
