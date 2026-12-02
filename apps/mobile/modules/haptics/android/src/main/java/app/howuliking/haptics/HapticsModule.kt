package app.howuliking.haptics

import android.content.Context
import android.media.AudioAttributes
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.view.View
import androidx.annotation.RequiresApi
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.math.roundToInt

class HapticsModule : Module() {
  private var activeVibrator: Vibrator? = null

  override fun definition() = ModuleDefinition {
    Name("HowULikingHaptics")

    AsyncFunction("play") { kind: String, strength: String ->
      val pattern = Pattern.entries.firstOrNull { it.name.equals(kind, ignoreCase = true) }
      val intensity = Strength.entries.firstOrNull { it.name.equals(strength, ignoreCase = true) }
      if (pattern != null && intensity != null) play(pattern, intensity)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("cancel") { cancel() }.runOnQueue(Queues.MAIN)
    OnActivityEntersBackground { cancel() }
  }

  private fun canPlay(view: View): Boolean = view.hasWindowFocus() && view.isHapticFeedbackEnabled &&
    Settings.System.getInt(view.context.contentResolver, Settings.System.HAPTIC_FEEDBACK_ENABLED, 1) != 0

  private fun cancel() {
    activeVibrator?.cancel()
    activeVibrator = null
  }

  @Suppress("DEPRECATION")
  private fun play(pattern: Pattern, strength: Strength) {
    cancel()
    val view = appContext.currentActivity?.window?.decorView ?: return
    if (!canPlay(view)) return

    val vibrator = vibrator(view.context) ?: return
    if (!vibrator.hasVibrator()) return

    val notification = pattern == Pattern.NOTIFICATION
    val timings = pattern.timings(strength)
    val started = runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        val usage = if (notification) VibrationAttributes.USAGE_NOTIFICATION else VibrationAttributes.USAGE_TOUCH
        vibrator.vibrate(pattern.effect(vibrator, strength, timings), VibrationAttributes.createForUsage(usage))
      } else {
        val usage = if (notification) AudioAttributes.USAGE_NOTIFICATION else AudioAttributes.USAGE_ASSISTANCE_SONIFICATION
        val attributes = AudioAttributes.Builder().setUsage(usage).build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          vibrator.vibrate(pattern.effect(vibrator, strength, timings), attributes)
        } else {
          vibrator.vibrate(timings, -1, attributes)
        }
      }
    }
    if (started.isSuccess) activeVibrator = vibrator
  }

  @Suppress("DEPRECATION")
  private fun vibrator(context: Context): Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
    context.getSystemService(VibratorManager::class.java)?.defaultVibrator
  } else {
    context.getSystemService(Vibrator::class.java)
  }
}

private enum class Strength(val amplitude: Float, val durationScale: Float) {
  LIGHT(0.46f, 0.70f),
  MEDIUM(0.78f, 0.85f),
  STRONG(1f, 1f),
}

private data class Tap(val time: Long, val duration: Long, val amplitude: Float)

private enum class Pattern(private vararg val taps: Tap) {
  UPLOAD(Tap(0, 500, 1f)),
  VOTE(Tap(0, 38, 1f)),
  NOTIFICATION(Tap(0, 65, 0.92f), Tap(155, 85, 1f)),
  CELEBRATION(Tap(0, 32, 0.76f), Tap(88, 36, 0.91f), Tap(226, 66, 1f));

  fun timings(strength: Strength): LongArray {
    val durations = LongArray(taps.size * 2)
    var previousEnd = 0L
    taps.forEachIndexed { index, tap ->
      val duration = (tap.duration * strength.durationScale).roundToInt().toLong()
      durations[index * 2] = tap.time - previousEnd
      durations[index * 2 + 1] = duration
      previousEnd = tap.time + duration
    }
    return durations
  }

  @RequiresApi(Build.VERSION_CODES.O)
  fun effect(vibrator: Vibrator, strength: Strength, timings: LongArray): VibrationEffect {
    val scale = strength.amplitude
    if (this == UPLOAD && Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA && vibrator.areEnvelopeEffectsSupported()) {
      uploadEnvelope(scale, taps[0].duration)?.let { return it }
    }
    // On/off motors still play the same rhythm, with strength expressed through pulse length.
    if (!vibrator.hasAmplitudeControl()) return VibrationEffect.createWaveform(timings, -1)
    if (this == UPLOAD) return uploadWaveform(scale, taps[0].duration)

    val amplitudes = IntArray(timings.size)
    taps.forEachIndexed { index, tap ->
      amplitudes[index * 2 + 1] = amplitude(tap.amplitude * scale)
    }
    return VibrationEffect.createWaveform(timings, amplitudes, -1)
  }

  @RequiresApi(Build.VERSION_CODES.BAKLAVA)
  private fun uploadEnvelope(scale: Float, duration: Long): VibrationEffect? = runCatching {
    VibrationEffect.BasicEnvelopeBuilder()
      .setInitialSharpness(0.4f)
      .addControlPoint(0.42f * scale, 0.4f, 25)
      .addControlPoint(scale, 0.4f, duration - 50)
      .addControlPoint(0f, 0.4f, 25)
      .build()
  }.getOrNull()

  @RequiresApi(Build.VERSION_CODES.O)
  private fun uploadWaveform(scale: Float, duration: Long): VibrationEffect {
    val steps = 16
    val timings = LongArray(steps) { step -> duration * (step + 1) / steps - duration * step / steps }
    val amplitudes = IntArray(steps) { step ->
      val rise = 0.42f + 0.58f * step / (steps - 3)
      val fade = (steps - step) * 0.34f
      amplitude(minOf(rise, fade) * scale)
    }
    return VibrationEffect.createWaveform(timings, amplitudes, -1)
  }

  private fun amplitude(value: Float): Int = (255 * value).roundToInt().coerceIn(1, 255)
}
