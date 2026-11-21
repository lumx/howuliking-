package app.howuliking.crashprivacy

import android.app.Application
import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import expo.modules.core.BasePackage
import expo.modules.core.interfaces.ApplicationLifecycleListener

class CrashPrivacyPackage : BasePackage() {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> = listOf(
    object : ApplicationLifecycleListener {
      override fun onCreate(application: Application) {
        if (application.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) return
        val manifest = application.packageManager.getApplicationInfo(application.packageName, PackageManager.GET_META_DATA)
        val dsn = manifest.metaData?.getString("app.howuliking.crash_dsn") ?: return
        val environment = manifest.metaData?.getString("app.howuliking.crash_environment") ?: return
        CrashReporting.restore(application, dsn, environment)
      }
    }
  )
}
