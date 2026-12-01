package app.howuliking.phototransfer

import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.workDataOf
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.TimeUnit

class PhotoTransferModule : Module() {
  private val manager: WorkManager
    get() = WorkManager.getInstance(requireNotNull(appContext.reactContext))

  override fun definition() = ModuleDefinition {
    Name("HowULikingPhotoTransfer")

    Function("setDiagnosticEpoch") { epoch: String? -> TransferCompletions.setEpoch(epoch) }

    AsyncFunction("enqueue") { name: String, file: String, url: String, sha256: String, length: Int, expiresMs: Double, epoch: String? ->
      val request = OneTimeWorkRequestBuilder<PhotoTransferWorker>()
        .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
        .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
        .setInputData(workDataOf(
          "file" to file, "url" to url, "sha256" to sha256, "length" to length, "expiresAt" to expiresMs.toLong(),
          "workName" to name, "diagnosticEpoch" to epoch
        ))
        .build()
      manager.enqueueUniqueWork(name, ExistingWorkPolicy.KEEP, request).result.get()
      Unit
    }

    AsyncFunction("takeCompletion") { name: String, epoch: String ->
      TransferCompletions.take(name, epoch)
    }

    AsyncFunction("failed") { name: String ->
      val states = manager.getWorkInfosForUniqueWork(name).get().map { it.state }
      states.isNotEmpty() && states.all { it == WorkInfo.State.FAILED || it == WorkInfo.State.CANCELLED }
    }

    AsyncFunction("uploadedBytes") { name: String ->
      val work = manager.getWorkInfosForUniqueWork(name).get()
      val active = work.firstOrNull { !it.state.isFinished }
      if (active != null) {
        if (active.state == WorkInfo.State.RUNNING) active.progress.getInt("bytesSent", 0) else 0
      } else {
        work.firstOrNull { it.state == WorkInfo.State.SUCCEEDED }?.outputData?.getInt("bytesSent", 0) ?: 0
      }
    }

    AsyncFunction("cancel") { name: String ->
      manager.cancelUniqueWork(name).result.get()
      Unit
    }
  }
}
