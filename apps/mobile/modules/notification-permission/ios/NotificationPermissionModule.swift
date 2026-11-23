import ExpoModulesCore
import UserNotifications

public final class NotificationPermissionModule: Module {
  public func definition() -> ModuleDefinition {
    Name("HowULikingNotificationPermission")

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
}
