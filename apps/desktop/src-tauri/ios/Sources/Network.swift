import Network

/// Pages on an iPhone do not learn whether it is on Wi-Fi, and pictures may have to wait for that.
enum Connection {
  private static let monitor = NWPathMonitor()

  static func watch() {
    monitor.pathUpdateHandler = { path in
      let now = name(path)
      DispatchQueue.main.async { Page.tell("network", now) }
    }
    monitor.start(queue: .main)
  }

  static func now() -> String { name(monitor.currentPath) }

  /// The Wi-Fi that another phone opens costs as much as the network of this one, which iOS may call free over 5G.
  private static func name(_ path: NWPath) -> String {
    let isMobile = path.usesInterfaceType(.cellular) && !path.usesInterfaceType(.wifi)
    return path.status != .satisfied ? "none" : path.isExpensive || isMobile ? "cellular" : "wifi"
  }
}
