import ExpoModulesCore
import Foundation

public final class PhotoStorageStartup: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication,
                          didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    // The app's Documents directory holds private draft originals and resumable transfer files.
    // Mark the directory in place so queued transfers from older builds can still use their URLs.
    do {
      var documents = try FileManager.default.url(for: .documentDirectory, in: .userDomainMask,
                                                  appropriateFor: nil, create: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try documents.setResourceValues(values)
    } catch {
      NSLog("Unable to exclude private round photos from backup.")
    }
    return true
  }
}
