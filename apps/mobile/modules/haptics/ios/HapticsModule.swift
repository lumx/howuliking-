import CoreHaptics
import ExpoModulesCore
import UIKit

public final class HapticsModule: Module {
  private var engine: CHHapticEngine?
  private var player: CHHapticPatternPlayer?
  private var playbackID = 0

  public func definition() -> ModuleDefinition {
    Name("HowULikingHaptics")

    AsyncFunction("play") { (kind: String, strength: String) in
      guard let kind = Pattern(rawValue: kind), let strength = Strength(rawValue: strength) else { return }
      MainActor.assumeIsolated { self.play(kind, strength: strength) }
    }.runOnQueue(.main)

    AsyncFunction("cancel") { MainActor.assumeIsolated { self.cancel() } }.runOnQueue(.main)
    OnAppEntersBackground { DispatchQueue.main.async { self.cancel() } }
  }

  @MainActor private var canPlay: Bool {
    UIApplication.shared.applicationState == .active
  }

  @MainActor private func cancel() {
    playbackID += 1
    try? player?.stop(atTime: CHHapticTimeImmediate)
    player = nil
  }

  @MainActor private func play(_ kind: Pattern, strength: Strength) {
    cancel()
    guard canPlay else { return }

    if CHHapticEngine.capabilitiesForHardware().supportsHaptics {
      do {
        let engine = try self.engine ?? CHHapticEngine()
        engine.playsHapticsOnly = true
        engine.isAutoShutdownEnabled = true
        self.engine = engine
        try engine.start()
        let player = try engine.makePlayer(with: kind.corePattern(strength: strength))
        try player.start(atTime: CHHapticTimeImmediate)
        self.player = player
        return
      } catch {
        engine = nil
      }
    }

    let id = playbackID
    let generator = UIImpactFeedbackGenerator(style: strength.impactStyle)
    generator.impactOccurred(intensity: CGFloat(kind.taps[0].intensity * strength.amplitude))
    let remaining = kind == .vote ? [(time: 0.055, intensity: Float(0.42))] :
      kind.taps.dropFirst().map { (time: $0.time, intensity: $0.intensity) }
    for tap in remaining {
      DispatchQueue.main.asyncAfter(deadline: .now() + tap.time) { [weak self] in
        guard let self, self.playbackID == id, self.canPlay else { return }
        generator.impactOccurred(intensity: CGFloat(tap.intensity * strength.amplitude))
      }
    }
  }
}

private enum Strength: String {
  case light, medium, strong

  var amplitude: Float {
    switch self {
    case .light: return 0.46
    case .medium: return 0.78
    case .strong: return 1
    }
  }

  var durationScale: TimeInterval {
    switch self {
    case .light: return 0.70
    case .medium: return 0.85
    case .strong: return 1
    }
  }

  @MainActor var impactStyle: UIImpactFeedbackGenerator.FeedbackStyle {
    switch self {
    case .light: return .light
    case .medium: return .medium
    case .strong: return .heavy
    }
  }
}

private enum Pattern: String {
  case upload, vote, notification, celebration

  var taps: [(time: TimeInterval, duration: TimeInterval, intensity: Float, sharpness: Float)] {
    switch self {
    case .upload: return [(0, 0.60, 0.42, 0.4), (0.16, 0, 0.61, 0.4), (0.32, 0, 0.81, 0.4), (0.50, 0, 1, 0.4)]
    case .vote: return [(0, 0.085, 1, 0.82)]
    case .notification: return [(0, 0.080, 0.92, 0.48), (0.170, 0.110, 1, 0.58)]
    case .celebration: return [(0, 0.055, 0.76, 0.75), (0.105, 0.065, 0.91, 0.85), (0.245, 0.110, 1, 0.65)]
    }
  }

  func corePattern(strength: Strength) throws -> CHHapticPattern {
    if self == .upload {
      let duration = taps[0].duration * strength.durationScale
      let event = CHHapticEvent(eventType: .hapticContinuous, parameters: [
        CHHapticEventParameter(parameterID: .hapticIntensity, value: strength.amplitude),
        CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.4),
      ], relativeTime: 0, duration: duration)
      let ramp = CHHapticParameterCurve(parameterID: .hapticIntensityControl, controlPoints: [
        .init(relativeTime: 0, value: 0.42),
        .init(relativeTime: duration - 0.04, value: 1),
        .init(relativeTime: duration, value: 0),
      ], relativeTime: 0)
      return try CHHapticPattern(events: [event], parameterCurves: [ramp])
    }

    let events = taps.map { tap in
      CHHapticEvent(eventType: .hapticContinuous, parameters: [
        CHHapticEventParameter(parameterID: .hapticIntensity, value: tap.intensity * strength.amplitude),
        CHHapticEventParameter(parameterID: .hapticSharpness, value: tap.sharpness),
      ], relativeTime: tap.time, duration: tap.duration * strength.durationScale)
    }
    let envelope = taps.flatMap { tap -> [CHHapticParameterCurve.ControlPoint] in
      let end = tap.time + tap.duration * strength.durationScale
      return [
        .init(relativeTime: tap.time, value: 0.45),
        .init(relativeTime: tap.time + 0.012, value: 1),
        .init(relativeTime: end - 0.018, value: 0.64),
        .init(relativeTime: end, value: 0)
      ]
    }
    let curve = CHHapticParameterCurve(parameterID: .hapticIntensityControl, controlPoints: envelope, relativeTime: 0)
    return try CHHapticPattern(events: events, parameterCurves: [curve])
  }
}
