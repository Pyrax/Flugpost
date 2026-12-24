import UIKit
import WebKit

/// What an iPhone needs around the page: its start picture, the color of the symbols at the top, room for the keyboard
/// and the way back. The same on Android is in MainActivity.kt.
@MainActor
final class Frame: NSObject {
  private static var symbols = UIStatusBarStyle.lightContent
  private let page: WKWebView
  /// Lies over the page until its first screen is there.
  private var cover: UIView?

  init(around page: WKWebView) {
    self.page = page
    super.init()
    addCover()
    makeRoomForKeyboard()
    let back = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(goBack))
    back.edges = .left
    page.addGestureRecognizer(back)
    page.scrollView.panGestureRecognizer.require(toFail: back)
    if let controller = page.window?.rootViewController { colorSymbols(of: controller) }
  }

  /// iOS takes its start picture away as soon as there is a window, and a page has nothing to show by then.
  private func addCover() {
    guard let frame = page.superview,
      let picture = UIStoryboard(name: "LaunchScreen", bundle: nil).instantiateInitialViewController()?.view
    else { return }
    picture.frame = frame.bounds
    picture.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    frame.addSubview(picture)
    cover = picture
    DispatchQueue.main.asyncAfter(deadline: .now() + 20) { self.removeCover() }
  }

  func removeCover() {
    guard let picture = cover else { return }
    cover = nil
    UIView.animate(withDuration: 0.15, animations: { picture.alpha = 0 }) { _ in picture.removeFromSuperview() }
  }

  /// The window of Tauri has no choice for this, so its class gets one.
  private func colorSymbols(of controller: UIViewController) {
    let choice: @convention(block) (UIViewController) -> Int = { _ in Frame.symbols.rawValue }
    let name = #selector(getter: UIViewController.preferredStatusBarStyle)
    class_addMethod(type(of: controller), name, imp_implementationWithBlock(choice), "q@:")
    controller.setNeedsStatusBarAppearanceUpdate()
  }

  func paint(isDarkAbove: Bool, ground: String) {
    Frame.symbols = isDarkAbove ? .darkContent : .lightContent
    page.window?.rootViewController?.setNeedsStatusBarAppearanceUpdate()
    guard let color = UIColor(hex: ground) else { return }
    for view in [page, page.superview, page.window] { view?.backgroundColor = color }
  }

  /// The keyboard would cover the page and push it up. Instead the page becomes smaller, as it does on Android.
  private func makeRoomForKeyboard() {
    let center = NotificationCenter.default
    let changes = UIResponder.keyboardWillChangeFrameNotification
    for name in [changes, UIResponder.keyboardWillShowNotification, UIResponder.keyboardWillHideNotification] {
      center.removeObserver(page, name: name, object: nil)
    }
    center.addObserver(forName: changes, object: nil, queue: .main) { [weak page] note in
      let keyboard = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect
      MainActor.assumeIsolated {
        guard let page, let room = page.superview, let screen = room.window?.screen, let keyboard else { return }
        // iOS counts from the corner of the screen, and on an iPad the window may begin elsewhere.
        let covered = room.convert(keyboard, from: screen.coordinateSpace)
        var free = room.bounds
        // The small keyboard of an iPad floats over the page.
        if covered.width >= free.width { free.size.height = min(free.height, max(0, covered.minY)) }
        page.frame = free
      }
    }
  }

  @objc private func goBack(_ swipe: UIScreenEdgePanGestureRecognizer) {
    guard swipe.state == .ended else { return }
    let isMeant = swipe.translation(in: page).x > 60 || swipe.velocity(in: page).x > 400
    // The page counts its steps and closes first what lies on top, see apps/web/src/app/router.ts.
    if isMeant { page.evaluateJavaScript("window.stepBack?.()", completionHandler: nil) }
  }
}

extension UIColor {
  /// "#f4f1ea", as a style writes it.
  convenience init?(hex: String) {
    let digits = hex.trimmingCharacters(in: .whitespaces).dropFirst()
    guard digits.count == 6, let value = Int(digits, radix: 16) else { return nil }
    let part = { (shift: Int) in CGFloat(value >> shift & 0xff) / 255 }
    self.init(red: part(16), green: part(8), blue: part(0), alpha: 1)
  }
}
