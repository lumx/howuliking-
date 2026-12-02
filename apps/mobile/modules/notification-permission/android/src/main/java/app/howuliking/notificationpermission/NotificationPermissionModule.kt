package app.howuliking.notificationpermission

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class NotificationPermissionModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("HowULikingNotificationPermission")

    AsyncFunction("prepareChannel") { prepareChannel() }
  }

  private fun prepareChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val context = requireNotNull(appContext.reactContext).applicationContext
    val manager = context.getSystemService(NotificationManager::class.java)
    // Keep using Firebase's delivery channel so upgrades honor its existing system settings.
    val id = "fcm_fallback_notification_channel"
    if (manager.getNotificationChannel(id) == null) {
      val channel = NotificationChannel(id, "Phone alerts", NotificationManager.IMPORTANCE_DEFAULT)
      channel.enableVibration(true)
      manager.createNotificationChannel(channel)
    }
    manager.createNotificationChannel(NotificationChannel(
      "round-send-completions", "Round sent", NotificationManager.IMPORTANCE_LOW
    ))
  }
}
