package app.howuliking.phototransfer

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.sharedobjects.SharedRef
import java.io.ByteArrayOutputStream

class FramePlacement : Record {
  @Field var width: Int = 0
  @Field var height: Int = 0
  @Field var centerX: Float = 0f
  @Field var centerY: Float = 0f
  @Field var drawWidth: Float = 0f
  @Field var drawHeight: Float = 0f
  @Field var degrees: Float = 0f
}

class PhotoFrameModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("HowULikingPhotoFrame")

    AsyncFunction("jpeg") { source: SharedRef<Bitmap>, frame: FramePlacement, quality: Double ->
      require(frame.width in 80..1440 && frame.height in 80..1440)
      val output = Bitmap.createBitmap(frame.width, frame.height, Bitmap.Config.ARGB_8888)
      try {
        val canvas = Canvas(output)
        canvas.drawColor(Color.BLACK)
        canvas.translate(frame.centerX, frame.centerY)
        canvas.rotate(frame.degrees)
        val halfWidth = frame.drawWidth / 2
        val halfHeight = frame.drawHeight / 2
        val dest = RectF(-halfWidth, -halfHeight, halfWidth, halfHeight)
        val bitmap = source.ref
        val software = if (Build.VERSION.SDK_INT >= 26 && bitmap.config == Bitmap.Config.HARDWARE)
          checkNotNull(bitmap.copy(Bitmap.Config.ARGB_8888, false)) else bitmap
        try {
          canvas.drawBitmap(software, null, dest, Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
        } finally {
          if (software !== bitmap) software.recycle()
        }
        ByteArrayOutputStream().use { bytes ->
          check(output.compress(Bitmap.CompressFormat.JPEG, (quality * 100).toInt(), bytes))
          bytes.toByteArray()
        }
      } finally {
        output.recycle()
      }
    }
  }
}
