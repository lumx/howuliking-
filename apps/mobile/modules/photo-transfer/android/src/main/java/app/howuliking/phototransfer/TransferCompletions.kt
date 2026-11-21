package app.howuliking.phototransfer

internal object TransferCompletions {
  private data class Completion(val status: Int?, val durationMs: Long)
  private val completions = LinkedHashMap<String, Completion>()
  private var activeEpoch: String? = null

  @Synchronized
  fun setEpoch(epoch: String?) {
    activeEpoch = epoch
    completions.clear()
  }

  @Synchronized
  fun put(name: String, epoch: String, status: Int?, durationMs: Long) {
    if (epoch != activeEpoch) return
    if (completions.size >= 32) completions.keys.firstOrNull()?.let(completions::remove)
    completions[name] = Completion(status, durationMs)
  }

  @Synchronized
  fun take(name: String, epoch: String): Map<String, Any>? {
    if (epoch != activeEpoch) return null
    val result = completions.remove(name) ?: return null
    return buildMap {
      put("durationMs", result.durationMs)
      result.status?.let { put("status", it) }
    }
  }
}
