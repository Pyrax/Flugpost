import Foundation

struct Problem: LocalizedError {
  let errorDescription: String?
  init(_ text: String) { errorDescription = text }
}

/// Files in a folder the person chose, such as an Obsidian vault. The same on Android is in Folders.kt.
enum Folders {
  private static let key = "folders"
  private static let gone = Problem("Choose this folder with the button again.")
  private static let late = Problem("This folder does not answer. Flugpost tries it again later.")

  /// iOS remembers a folder as data that can change. The page gets "<id>/<name>" for it, which never does, because the
  /// engine keeps under it what it wrote.
  private static var kept: [String: Data] {
    get { UserDefaults.standard.dictionary(forKey: key) as? [String: Data] ?? [:] }
    set { UserDefaults.standard.set(newValue, forKey: key) }
  }

  private static func find(_ mark: Data) -> (folder: URL, isStale: Bool)? {
    var isStale = false
    let folder = try? URL(
      resolvingBookmarkData: mark, options: .withoutImplicitStartAccessing, bookmarkDataIsStale: &isStale)
    // iOS goes on finding a deleted folder until the trash is emptied.
    guard let folder, !folder.pathComponents.contains(".Trash") else { return nil }
    return (folder, isStale)
  }

  static func keep(_ folder: URL) throws -> String {
    let isOpen = folder.startAccessingSecurityScopedResource()
    defer { if isOpen { folder.stopAccessingSecurityScopedResource() } }
    let known = kept.first { find($0.value)?.folder.standardizedFileURL == folder.standardizedFileURL }?.key
    // The folder of another app is called "Documents" on the disk.
    let name = try? folder.resourceValues(forKeys: [.localizedNameKey]).localizedName
    let address = known ?? "\(UUID().uuidString)/\(name ?? folder.lastPathComponent)"
    kept[address] = try folder.bookmarkData(options: .minimalBookmark)
    return address
  }

  private static func inside<T>(_ address: String, _ work: (URL) throws -> T) throws -> T {
    guard let mark = kept[address], let (folder, isStale) = find(mark) else { throw gone }
    let isOpen = folder.startAccessingSecurityScopedResource()
    defer { if isOpen { folder.stopAccessingSecurityScopedResource() } }
    // Otherwise a folder that is away would look as if the person had deleted every file in it.
    guard (try? folder.checkResourceIsReachable()) == true else { throw gone }
    if isStale { kept[address] = (try? folder.bookmarkData(options: .minimalBookmark)) ?? mark }
    do {
      return try work(folder)
    } catch let error as CocoaError {
      switch error.code {
      case .userCancelled: throw late
      case .fileReadNoPermission, .fileWriteNoPermission: throw gone
      default: throw error
      }
    }
  }

  private static func place(_ folder: URL, _ path: String) -> URL {
    path.split(separator: "/").filter { $0 != "." && $0 != ".." }
      .reduce(folder) { $0.appendingPathComponent(String($1)) }
  }

  /// Other programs and clouds use the same files, so iOS says when it is our turn. A cloud may never answer.
  private static func inTurn<T>(
    _ ask: (NSFileCoordinator, NSErrorPointer, @escaping (URL) -> Void) -> Void, _ work: @escaping (URL) throws -> T
  ) throws -> T {
    let coordinator = NSFileCoordinator()
    let limit = DispatchWorkItem { coordinator.cancel() }
    DispatchQueue.global().asyncAfter(deadline: .now() + 20, execute: limit)
    defer { limit.cancel() }
    var problem: NSError?
    var result: Result<T, Error>?
    ask(coordinator, &problem) { place in result = Result { try work(place) } }
    guard let result else { throw problem ?? CocoaError(.userCancelled) }
    return try result.get()
  }

  private static func reading<T>(_ file: URL, _ work: @escaping (URL) throws -> T) throws -> T {
    try inTurn({ $0.coordinate(readingItemAt: file, error: $1, byAccessor: $2) }, work)
  }

  /// Nil says that there is no such file. The engine takes that for the wish of the person and never writes it again,
  /// so everything else has to be an error.
  static func read(_ address: String, _ path: String) throws -> String? {
    try inside(address) { folder in
      let file = place(folder, path)
      let look = { () throws -> String? in
        do {
          return try reading(file) { String(decoding: try Data(contentsOf: $0), as: UTF8.self) }
        } catch let error as CocoaError where [.fileReadNoSuchFile, .fileNoSuchFile].contains(error.code) {
          return nil
        }
      }
      let cloud = try? file.resourceValues(forKeys: [.isUbiquitousItemKey, .ubiquitousItemDownloadingStatusKey])
      if cloud?.isUbiquitousItem == true, cloud?.ubiquitousItemDownloadingStatus != .current {
        try? FileManager.default.startDownloadingUbiquitousItem(at: file)
        // This version is old. The engine would write over what the person changed on another device.
        if cloud?.ubiquitousItemDownloadingStatus == .downloaded { throw late }
      }
      if let found = try look() { return found }
      // A folder of another app can look empty at first and has its files a moment later.
      let isEmpty = try reading(folder) { try FileManager.default.contentsOfDirectory(atPath: $0.path).isEmpty }
      if !isEmpty { return nil }
      Thread.sleep(forTimeInterval: 1)
      return try look()
    }
  }

  static func write(_ address: String, _ path: String, _ content: String) throws {
    try inside(address) { folder in
      let file = place(folder, path)
      try inTurn({ $0.coordinate(writingItemAt: file, error: $1, byAccessor: $2) }) { file in
        let parent = file.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
        try Data(content.utf8).write(to: file, options: .atomic)
      }
    }
  }
}
