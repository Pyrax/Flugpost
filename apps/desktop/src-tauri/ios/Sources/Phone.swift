import Tauri
import UIKit
import UniformTypeIdentifiers
import WebKit

/// What an iPhone does for the page, see apps/web/src/client/phone.ts. The same on Android is in Phone.kt.
class Phone: Plugin {
  private struct Look: Decodable { let isDarkAbove: Bool; let ground: String }
  private struct Link: Decodable { let address: String }
  private struct Wish: Decodable { let on: Bool }
  private struct Words: Decodable { let text: String }
  private struct Speech: Decodable { let text: String; let lang: String; let rate: Float }
  private struct File: Decodable { let name: String; let text: String }
  private struct Place: Decodable { let folder: String; let path: String; let content: String? }
  private struct Several: Decodable { let several: Bool }
  private struct Found: Encodable { let name: String; let text: String }

  private static let mostBytes = 60_000_000
  /// A folder may lie in a cloud, so files never hold up anything else.
  private let files = DispatchQueue(label: "files")
  private var frame: Frame?

  override func load(webview: WKWebView) {
    MainActor.assumeIsolated {
      Page.view = webview
      frame = Frame(around: webview)
    }
    Connection.watch()
  }

  /// Everything about the screen belongs on the main thread, and commands come on another one.
  private func onScreen(_ invoke: Invoke, _ work: @escaping @MainActor () -> Void) {
    DispatchQueue.main.async {
      work()
      invoke.resolve()
    }
  }

  private func later<T: Encodable>(_ invoke: Invoke, _ work: @escaping () throws -> T) {
    files.async {
      do { invoke.resolve(try work()) } catch { invoke.reject(error.localizedDescription) }
    }
  }

  @objc public func bars(_ invoke: Invoke) throws {
    let look = try invoke.parseArgs(Look.self)
    onScreen(invoke) { self.frame?.paint(isDarkAbove: look.isDarkAbove, ground: look.ground) }
  }

  @objc public func ready(_ invoke: Invoke) {
    onScreen(invoke) { self.frame?.removeCover() }
  }

  /// Not on the queue of the commands. An answer waits for the main thread, and that may wait for the queue, see `arrive`.
  @objc public func network(_ invoke: Invoke) {
    DispatchQueue.main.async { invoke.resolve(Connection.now()) }
  }

  // Where the page has to go. The first one comes from Rust, see src/phone.rs.

  @objc public func arrive(_ invoke: Invoke) throws {
    let link = try invoke.parseArgs(Link.self)
    // Rust waits for the answer on the main thread.
    invoke.resolve()
    DispatchQueue.main.async { Arrival.tell(Arrival.of(link.address)) }
  }

  @objc public func takePath(_ invoke: Invoke) {
    DispatchQueue.main.async { invoke.resolve(Arrival.take()) }
  }

  // Notifications, and the news they tell about

  /// Answers when iOS has it, because the app may stand still right after that.
  @objc public func note(_ invoke: Invoke) throws {
    let note = try invoke.parseArgs(Notes.Note.self)
    Task {
      do {
        try await Notes.show(note)
        invoke.resolve()
      } catch { invoke.reject(error.localizedDescription) }
    }
  }

  @objc public func mayNote(_ invoke: Invoke) {
    Task { invoke.resolve(await Notes.state()) }
  }

  @objc public func askToNote(_ invoke: Invoke) {
    Task { invoke.resolve(await Notes.ask()) }
  }

  @objc public func noteSettings(_ invoke: Invoke) {
    onScreen(invoke) {
      guard let settings = URL(string: UIApplication.openNotificationSettingsURLString) else { return }
      UIApplication.shared.open(settings)
    }
  }

  /// The page has looked for news in the background.
  @objc public func worked(_ invoke: Invoke) {
    onScreen(invoke) { Refresh.finish(true) }
  }

  // Reading aloud

  @objc public func say(_ invoke: Invoke) throws {
    let speech = try invoke.parseArgs(Speech.self)
    DispatchQueue.main.async {
      Voice.shared.say(speech.text, lang: speech.lang, rate: speech.rate) { invoke.resolve($0) }
    }
  }

  @objc public func hush(_ invoke: Invoke) {
    onScreen(invoke) { Voice.shared.stop() }
  }

  // Links, texts and files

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

  /// A page may only copy in the very moment of a tap, and a whole article takes the engine longer than that.
  @objc public func copy(_ invoke: Invoke) throws {
    let words = try invoke.parseArgs(Words.self)
    onScreen(invoke) { UIPasteboard.general.string = words.text }
  }

  @objc public func pickFolder(_ invoke: Invoke) {
    DispatchQueue.main.async {
      let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
      Chooser.show(picker, over: self.manager.viewController) { chosen in
        self.later(invoke) { try chosen.first.map(Folders.keep) }
      }
    }
  }

  @objc public func readFile(_ invoke: Invoke) throws {
    let place = try invoke.parseArgs(Place.self)
    later(invoke) { try Folders.read(place.folder, place.path) }
  }

  @objc public func writeFile(_ invoke: Invoke) throws {
    let place = try invoke.parseArgs(Place.self)
    later(invoke) { () -> Bool in
      try Folders.write(place.folder, place.path, place.content ?? "")
      return true
    }
  }

  /// iPhones know no type for lists of feeds and for packages, so everything can be chosen.
  @objc public func pickFiles(_ invoke: Invoke) throws {
    let wish = try invoke.parseArgs(Several.self)
    DispatchQueue.main.async {
      let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
      picker.allowsMultipleSelection = wish.several
      Chooser.show(picker, over: self.manager.viewController) { chosen in
        self.later(invoke) { try chosen.map(Phone.take) }
      }
    }
  }

  private static func take(_ copy: URL) throws -> Found {
    defer { try? FileManager.default.removeItem(at: copy) }
    let size = try copy.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
    if size > mostBytes { throw Problem("This file is too large.") }
    return Found(name: copy.lastPathComponent, text: String(decoding: try Data(contentsOf: copy), as: UTF8.self))
  }

  /// The person chooses where the file goes.
  @objc public func saveFile(_ invoke: Invoke) throws {
    let file = try invoke.parseArgs(File.self)
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let copy = folder.appendingPathComponent(file.name.replacingOccurrences(of: "/", with: "-"))
    try Data(file.text.utf8).write(to: copy)
    DispatchQueue.main.async {
      let picker = UIDocumentPickerViewController(forExporting: [copy], asCopy: true)
      Chooser.show(picker, over: self.manager.viewController) { _ in
        try? FileManager.default.removeItem(at: folder)
        invoke.resolve()
      }
    }
  }

  // The AI of the iPhone

  /// While someone waits for the AI, because it stops when the screen goes dark.
  @objc public func stayAwake(_ invoke: Invoke) throws {
    let wish = try invoke.parseArgs(Wish.self)
    onScreen(invoke) { UIApplication.shared.isIdleTimerDisabled = wish.on }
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

/// Runs while Rust prepares the app and before iOS starts it, which is what the first two need.
@_cdecl("init_plugin_phone")
public func initPlugin() -> Plugin {
  Notes.prepare()
  Refresh.prepare()
  return Phone()
}
