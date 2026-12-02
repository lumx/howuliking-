import ExpoModulesCore
import UIKit

private struct FramePlacement: Record {
  @Field var width: Int = 0
  @Field var height: Int = 0
  @Field var centerX: Double = 0
  @Field var centerY: Double = 0
  @Field var drawWidth: Double = 0
  @Field var drawHeight: Double = 0
  @Field var degrees: Double = 0
}

public class PhotoFrameModule: Module {
  public func definition() -> ModuleDefinition {
    Name("HowULikingPhotoFrame")

    AsyncFunction("jpeg") { (source: SharedRef<UIImage>, frame: FramePlacement, quality: Double) -> Data in
      guard (80...1440).contains(frame.width), (80...1440).contains(frame.height) else {
        throw NSError(domain: "HowULikingPhotoFrame", code: 1)
      }
      let size = CGSize(width: frame.width, height: frame.height)
      let format = UIGraphicsImageRendererFormat()
      format.scale = 1
      format.opaque = true
      return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: quality) { context in
        UIColor.black.setFill()
        context.fill(CGRect(origin: .zero, size: size))
        context.cgContext.translateBy(x: frame.centerX, y: frame.centerY)
        context.cgContext.rotate(by: frame.degrees * .pi / 180)
        source.ref.draw(in: CGRect(x: -frame.drawWidth / 2, y: -frame.drawHeight / 2,
                                   width: frame.drawWidth, height: frame.drawHeight))
      }
    }
  }
}
