import AVFoundation

/// Reads texts aloud, also while the screen is dark, which a page cannot do. The same on Android is in Voice.kt.
@MainActor
final class Voice: NSObject, AVSpeechSynthesizerDelegate {
  static let shared = Voice()
  private let speaker = AVSpeechSynthesizer()
  private var now: (words: AVSpeechUtterance, done: (Bool) -> Void)?

  private override init() {
    super.init()
    speaker.delegate = self
    // Someone calls, for example, or the headphones are gone and everybody around would hear it. The page then waits.
    for name in [AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification] {
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { note in
        let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
        let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
        let isStopped =
          type == AVAudioSession.InterruptionType.began.rawValue
          || reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue
        if isStopped { MainActor.assumeIsolated { Page.tell("hush") } }
      }
    }
  }

  /// Answers with true when the text was spoken or stopped, and with false when there is no voice for it.
  func say(_ text: String, lang: String, rate: Float, done: @escaping (Bool) -> Void) {
    finish()
    guard let voice = Voice.choose(lang) else { return done(false) }
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(.playback, mode: .spokenAudio)
    try? session.setActive(true)
    let words = AVSpeechUtterance(string: text)
    words.voice = voice
    words.rate = Voice.speed(rate)
    now = (words, done)
    speaker.speak(words)
  }

  func stop() {
    finish()
    // The next part may follow at once. Otherwise other apps go on with their music.
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
      if self.now == nil {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      }
    }
  }

  private func finish() {
    guard let last = now else { return }
    now = nil
    speaker.stopSpeaking(at: .immediate)
    last.done(true)
  }

  private func finish(_ words: AVSpeechUtterance) {
    // What was stopped reports it late.
    guard let last = now, last.words === words else { return }
    now = nil
    last.done(true)
  }

  /// iOS counts from 0 to 1 and calls 0.5 normal, but 1 is four times as fast. Measured, 0.68 is twice as fast.
  private static func speed(_ rate: Float) -> Float {
    AVSpeechUtteranceDefaultSpeechRate + (rate - 1) * (rate < 1 ? 0.85 : 0.18)
  }

  private static func code(_ language: String) -> Substring? { language.lowercased().split(separator: "-").first }

  /// A better voice that the person has loaded, or else the one of iOS, both in the region of the person if they can.
  private static func choose(_ lang: String) -> AVSpeechSynthesisVoice? {
    let wanted = lang.isEmpty ? AVSpeechSynthesisVoice.currentLanguageCode() : lang
    let own = Locale.preferredLanguages.first { code($0) == code(wanted) } ?? wanted
    let known = AVSpeechSynthesisVoice.speechVoices().filter { code($0.language) == code(wanted) }
    let better = known.filter { $0.quality != .default }
      .max { ($0.language == own ? 10 : 0) + $0.quality.rawValue < ($1.language == own ? 10 : 0) + $1.quality.rawValue }
    return better ?? AVSpeechSynthesisVoice(language: own) ?? AVSpeechSynthesisVoice(language: wanted) ?? known.first
  }

  nonisolated func speechSynthesizer(_ speaker: AVSpeechSynthesizer, didFinish words: AVSpeechUtterance) {
    DispatchQueue.main.async { self.finish(words) }
  }

  nonisolated func speechSynthesizer(_ speaker: AVSpeechSynthesizer, didCancel words: AVSpeechUtterance) {
    DispatchQueue.main.async { self.finish(words) }
  }
}
