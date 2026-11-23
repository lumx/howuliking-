import ExpoModulesCore
import UIKit
import UserNotifications

public final class NotificationPermissionModule: Module {
  public func definition() -> ModuleDefinition {
    Name("HowULikingNotificationPermission")

    AsyncFunction("openSettings") { () async -> Bool in
      await self.openSettings()
    }

    AsyncFunction("permission") { (prompt: Bool) async throws -> String in
      let center = UNUserNotificationCenter.current()
      if prompt {
        _ = try await center.requestAuthorization(options: [.alert, .badge, .sound])
      }
      switch await center.notificationSettings().authorizationStatus {
      case .authorized, .provisional, .ephemeral: return "allowed"
      case .notDetermined: return "undetermined"
      default: return "denied"
      }
    }
  }

  @MainActor private func openSettings() async -> Bool {
    let settings: String
    if #available(iOS 16.0, *) {
      settings = UIApplication.openNotificationSettingsURLString
    } else {
      settings = UIApplication.openSettingsURLString
    }
    guard let url = URL(string: settings) else { return false }
    return await UIApplication.shared.open(url)
  }
}
