import BackgroundTasks
import UIKit

/// Looks for news while nobody sees the app. iOS decides when, and that can be hours apart. The same on Android is in
/// RefreshJob.kt.
@MainActor
enum Refresh {
  private static let news = "io.github.pyrax.flugpost.news"
  private static let night = "io.github.pyrax.flugpost.night"
  private static var end: ((Bool) -> Void)?
  private static var clock: Timer?
  private static var round = 0

  /// iOS accepts this only before it has started the app.
  nonisolated static func prepare() {
    // This one gets about half a minute.
    register(news, detail: "short")
    // This one gets some minutes, mostly at night while the iPhone charges.
    register(night, detail: "long")
    let center = NotificationCenter.default
    center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
      schedule()
    }
    center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { finish(true) }
    }
  }

  private nonisolated static func register(_ name: String, detail: String) {
    BGTaskScheduler.shared.register(forTaskWithIdentifier: name, using: .main) { task in
      MainActor.assumeIsolated {
        schedule()
        task.expirationHandler = { DispatchQueue.main.async { finish(false) } }
        start(detail) { task.setTaskCompleted(success: $0) }
      }
    }
  }

  private nonisolated static func schedule() {
    let soon = BGAppRefreshTaskRequest(identifier: news)
    soon.earliestBeginDate = Date(timeIntervalSinceNow: 30 * 60)
    submit(soon)
    BGTaskScheduler.shared.getPendingTaskRequests { waiting in
      // Asking again would start the wait for a good moment anew.
      if waiting.contains(where: { $0.identifier == night }) { return }
      let later = BGProcessingTaskRequest(identifier: night)
      later.requiresNetworkConnectivity = true
      later.requiresExternalPower = true
      submit(later)
    }
  }

  private nonisolated static func submit(_ request: BGTaskRequest) {
    do {
      try BGTaskScheduler.shared.submit(request)
    } catch {
      // The person does not allow it in the settings of the iPhone. The simulator never does.
      NSLog("Flugpost: \(request.identifier) was refused. \(error)")
    }
  }

  /// Lets the page look for news. It says when it is done, see `worked` in Phone.swift.
  static func start(_ detail: String, done: @escaping (Bool) -> Void) {
    // On the screen, the app looks for news by itself. The longer round does all that a short one does.
    if UIApplication.shared.applicationState == .active || (end != nil && detail == "short") { return done(true) }
    finish(true)
    end = done
    round += 1
    let wish = "\(round) \(detail)"
    clock = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in
      // A page works in the background for as long as something is asked of it. It takes each round only once, and hears
      // of it here too when it still has to load, or to load again because iOS ended its process.
      MainActor.assumeIsolated { Page.tell("work", wish) }
    }
    clock?.fire()
  }

  /// Ends the round that is running, because it is done, because the time is over or because someone opens the app.
  static func finish(_ isDone: Bool) {
    clock?.invalidate()
    clock = nil
    let last = end
    end = nil
    last?(isDone)
  }
}
