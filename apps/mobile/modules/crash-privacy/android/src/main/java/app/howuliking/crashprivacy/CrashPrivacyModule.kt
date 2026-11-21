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
  private val key = "consent-v1"

  private fun preferences(context: Context) = context.getSharedPreferences("crash-reporting", Context.MODE_PRIVATE)
  private fun cache(context: Context) = File(context.cacheDir, "howuliking-crash-reports")

  fun isEnabled(context: Context) = preferences(context).getBoolean(key, false)

  @Synchronized
  fun restore(context: Context, dsn: String, environment: String) {
    if (isEnabled(context)) start(context, dsn, environment)
  }

  @Synchronized
  fun setEnabled(context: Context, enabled: Boolean, dsn: String, environment: String) {
    if (enabled && !isEnabled(context)) clearCache(context)
    check(preferences(context).edit().putBoolean(key, enabled).commit())
    if (enabled) {
      start(context, dsn, environment)
    } else {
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
    val consent = preferences(context)
    SentryAndroid.init(context) { options ->
      options.dsn = dsn
      options.environment = environment
      options.cacheDirPath = cache(context).absolutePath
      options.setTransportGate { consent.getBoolean(key, false) }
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
        if (!consent.getBoolean(key, false) || exceptions.isEmpty() ||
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
