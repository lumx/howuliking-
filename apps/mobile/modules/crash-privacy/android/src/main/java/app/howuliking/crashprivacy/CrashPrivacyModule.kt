package app.howuliking.crashprivacy

import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import io.sentry.Sentry
import io.sentry.android.core.SentryAndroid
import java.io.File

class CrashPrivacyModule : Module() {
  private val context: Context get() = requireNotNull(appContext.reactContext).applicationContext

  override fun definition() = ModuleDefinition {
    Name("HowULikingCrashPrivacy")

    AsyncFunction("isEnabled") { CrashReporting.isEnabled(context) }

    AsyncFunction("start") { dsn: String, environment: String ->
      CrashReporting.restore(context, dsn, environment)
    }

    AsyncFunction("setEnabled") { enabled: Boolean, dsn: String, environment: String ->
      CrashReporting.setEnabled(context, enabled, dsn, environment)
    }
  }
}

internal object CrashReporting {
  private fun consentFile(context: Context) = File(context.noBackupFilesDir, "crash-reporting-enabled")
  private fun cache(context: Context) = File(context.cacheDir, "howuliking-crash-reports")

  fun isEnabled(context: Context) = consentFile(context).isFile

  @Synchronized
  fun restore(context: Context, dsn: String, environment: String) {
    context.getSharedPreferences("crash-reporting", Context.MODE_PRIVATE).edit().remove("consent-v1").apply()
    if (isEnabled(context)) start(context, dsn, environment)
    else runCatching { clearCache(context) }
  }

  @Synchronized
  fun setEnabled(context: Context, enabled: Boolean, dsn: String, environment: String) {
    if (enabled && !isEnabled(context)) clearCache(context)
    if (enabled) {
      val consent = consentFile(context)
      check(consent.createNewFile() || consent.isFile)
      start(context, dsn, environment)
    } else {
      val consent = consentFile(context)
      check(!consent.exists() || consent.delete())
      Sentry.close()
      clearCache(context)
    }
  }

  private fun clearCache(context: Context) {
    val cache = cache(context)
    check(!cache.exists() || cache.deleteRecursively())
  }

  private fun start(context: Context, dsn: String, environment: String) {
    if (Sentry.isEnabled()) return
    SentryAndroid.init(context) { options ->
      options.dsn = dsn
      options.environment = environment
      options.cacheDirPath = cache(context).absolutePath
      options.setTransportGate { isEnabled(context) }
      options.shutdownTimeoutMillis = 0
      options.maxCacheItems = 12
      options.maxBreadcrumbs = 0
      options.isSendDefaultPii = false
      options.isSendClientReports = false
      options.isEnableAutoSessionTracking = false
      options.isEnableActivityLifecycleBreadcrumbs = false
      options.isEnableAppLifecycleBreadcrumbs = false
      options.isEnableSystemEventBreadcrumbs = false
      options.isEnableAppComponentBreadcrumbs = false
      options.isEnableNetworkEventBreadcrumbs = false
      options.isEnableUserInteractionBreadcrumbs = false
      options.isEnableAutoActivityLifecycleTracing = false
      // NDK minidumps contain process memory and bypass the event scrubber.
      options.isEnableNdk = false
      options.isEnableScopeSync = false
      options.isAnrEnabled = false
      options.logs.isEnabled = false
      options.metrics.isEnabled = false
      options.beforeSend = io.sentry.SentryOptions.BeforeSendCallback { event, hint ->
        val exceptions = event.exceptions.orEmpty()
        if (!isEnabled(context) || exceptions.isEmpty() ||
          exceptions.any { it.type?.contains("JavascriptException") == true }) {
          null
        } else {
          exceptions.forEach { it.value = "Native crash" }
          event.user = null
          event.request = null
          event.message = null
          event.serverName = null
          event.transaction = null
          event.breadcrumbs = null
          event.tags = null
          event.extras = null
          event.contexts.keys().toList().filter { it != "os" }.forEach(event.contexts::remove)
          hint.clearAttachments()
          event
        }
      }
    }
  }
}
