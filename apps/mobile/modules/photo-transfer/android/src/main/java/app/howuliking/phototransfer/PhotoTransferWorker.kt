package app.howuliking.phototransfer

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import androidx.work.ForegroundInfo
import androidx.work.Worker
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI

class PhotoTransferWorker(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
  @Volatile
  private var connection: HttpURLConnection? = null

  override fun doWork(): Result {
    val expiry = inputData.getLong("expiresAt", 0)
    if (System.currentTimeMillis() >= expiry) return Result.failure()
    val uri = Uri.parse(inputData.getString("file") ?: return Result.failure())
    val length = inputData.getInt("length", 0)
    val checksum = inputData.getString("sha256") ?: return Result.failure()
    val url = inputData.getString("url") ?: return Result.failure()
    if (uri.scheme != "file" || length <= 0) return Result.failure()

    val started = SystemClock.elapsedRealtime()
    var status: Int? = null
    var sent = false
    try {
      val file = File(uri.path ?: return Result.failure()).canonicalFile
      if (!file.toPath().startsWith(applicationContext.filesDir.canonicalFile.toPath())
          && !file.toPath().startsWith(applicationContext.cacheDir.canonicalFile.toPath())) {
        return Result.failure()
      }
      if (!file.isFile || file.length() != length.toLong()) return Result.failure()
      val http = URI(url).toURL().openConnection() as? HttpURLConnection ?: return Result.failure()
      connection = http
      http.instanceFollowRedirects = false
      http.connectTimeout = 15_000
      http.readTimeout = 30_000
      http.requestMethod = "PUT"
      http.doOutput = true
      http.setFixedLengthStreamingMode(length)
      http.setRequestProperty("Content-Type", "image/jpeg")
      http.setRequestProperty("x-amz-checksum-sha256", checksum)
      sent = true
      http.outputStream.use { output ->
        file.inputStream().use { input ->
          val buffer = ByteArray(64 * 1024)
          var bytesSent = 0
          var lastUpdate = started - 250
          while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            output.write(buffer, 0, read)
            bytesSent += read
            val now = SystemClock.elapsedRealtime()
            if (now - lastUpdate >= 250 || bytesSent == length) {
              setProgressAsync(workDataOf("bytesSent" to bytesSent))
              lastUpdate = now
            }
          }
        }
      }
      status = http.responseCode
      return when (status) {
        in 200..299 -> Result.success(workDataOf("bytesSent" to length))
        408, 429, in 500..599 -> Result.retry()
        else -> Result.failure()
      }
    } catch (_: IOException) {
      return if (System.currentTimeMillis() < expiry) Result.retry() else Result.failure()
    } finally {
      val epoch = inputData.getString("diagnosticEpoch")
      val name = inputData.getString("workName")
      if (sent && epoch != null && name != null && !isStopped) {
        TransferCompletions.put(name, epoch, status, SystemClock.elapsedRealtime() - started)
      }
      connection?.disconnect()
      connection = null
    }
  }

  override fun onStopped() {
    connection?.disconnect()
  }

  @Suppress("DEPRECATION")
  override fun getForegroundInfo(): ForegroundInfo {
    val channelId = "photo-transfers"
    val notification = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val manager = applicationContext.getSystemService(NotificationManager::class.java)
      manager.createNotificationChannel(NotificationChannel(channelId, "Photo uploads", NotificationManager.IMPORTANCE_LOW))
      Notification.Builder(applicationContext, channelId)
    } else {
      Notification.Builder(applicationContext)
    }
    return ForegroundInfo(id.hashCode(), notification.setContentTitle("Uploading photo")
      .setSmallIcon(android.R.drawable.stat_sys_upload).setOngoing(true).build())
  }
}
