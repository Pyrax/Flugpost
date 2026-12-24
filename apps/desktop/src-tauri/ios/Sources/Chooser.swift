import UIKit

/// Waits until the person has chosen a file or a folder. Answers with nothing when they close the window.
@MainActor
final class Chooser: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
  /// The window does not keep it, so it stays here.
  private static var current: Chooser?
  private var done: (([URL]) -> Void)?

  static func show(
    _ picker: UIDocumentPickerViewController, over page: UIViewController?, done: @escaping ([URL]) -> Void
  ) {
    current?.finish([])
    guard var top = page else { return done([]) }
    while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
    let chooser = Chooser()
    chooser.done = done
    current = chooser
    picker.delegate = chooser
    picker.presentationController?.delegate = chooser
    top.present(picker, animated: true)
  }

  private func finish(_ chosen: [URL]) {
    let last = done
    done = nil
    if Chooser.current === self { Chooser.current = nil }
    last?(chosen)
  }

  func documentPicker(_ picker: UIDocumentPickerViewController, didPickDocumentsAt chosen: [URL]) { finish(chosen) }
  func documentPickerWasCancelled(_ picker: UIDocumentPickerViewController) { finish([]) }
  /// Someone swiped the window away.
  func presentationControllerDidDismiss(_ controller: UIPresentationController) { finish([]) }
}
