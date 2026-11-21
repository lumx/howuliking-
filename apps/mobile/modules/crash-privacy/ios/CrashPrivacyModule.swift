import ExpoModulesCore
import Foundation
import Sentry

public final class CrashPrivacyStartup: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication,
                          didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    #if !DEBUG
    if let dsn = Bundle.main.object(forInfoDictionaryKey: "HowULikingCrashDsn") as? String,
       let environment = Bundle.main.object(forInfoDictionaryKey: "HowULikingCrashEnvironment") as? String {
      CrashReporting.shared.restore(dsn: dsn, environment: environment)
    }
    #endif
    return true
  }
}

public final class CrashPrivacyModule: Module {
  public func definition() -> ModuleDefinition {
    Name("HowULikingCrashPrivacy")

    AsyncFunction("isEnabled") { CrashReporting.shared.isEnabled }.runOnQueue(.main)

    AsyncFunction("start") { (dsn: String, environment: String) in
      CrashReporting.shared.restore(dsn: dsn, environment: environment)
    }.runOnQueue(.main)

    AsyncFunction("setEnabled") { (enabled: Bool, dsn: String, environment: String) in
      try CrashReporting.shared.setEnabled(enabled, dsn: dsn, environment: environment)
    }.runOnQueue(.main)
  }
}

private final class CrashReporting {
  static let shared = CrashReporting()
  private let consentDirectory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("HowULikingCrashConsent", isDirectory: true)
  private var consentFile: URL { consentDirectory.appendingPathComponent("enabled") }
  private var uploadKey: String?
  private let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("HowULikingCrashReports", isDirectory: true)

  var isEnabled: Bool { FileManager.default.fileExists(atPath: consentFile.path) }

  func restore(dsn: String, environment: String) {
    UserDefaults.standard.removeObject(forKey: "howuliking.crash-consent.v1")
    if isEnabled {
      start(dsn: dsn, environment: environment)
    } else {
      try? clearCache()
    }
  }

  func setEnabled(_ enabled: Bool, dsn: String, environment: String) throws {
    if enabled && !isEnabled { try clearCache() }
    if enabled {
      var directory = consentDirectory
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try directory.setResourceValues(values)
      try Data().write(to: consentFile, options: .atomic)
      start(dsn: dsn, environment: environment)
    } else {
      if isEnabled { try FileManager.default.removeItem(at: consentFile) }
      // Close upload permission before the SDK can retry any cached envelopes.
      CrashReportTransport.gate.withdraw()
      uploadKey = nil
      SentrySDK.close()
      try clearCache()
    }
  }

  private func clearCache() throws {
    if FileManager.default.fileExists(atPath: cache.path) {
      try FileManager.default.removeItem(at: cache)
    }
  }

  private func start(dsn: String, environment: String) {
    guard uploadKey == nil else { return }
    let key = UUID().uuidString
    uploadKey = key
    let transport = CrashReportTransport.session(for: key)
    SentrySDK.start { options in
      options.dsn = dsn
      options.environment = environment
      options.cacheDirectoryPath = self.cache.path
      options.urlSession = transport
      options.shutdownTimeInterval = 0
      options.maxCacheItems = 12
      options.sendDefaultPii = false
      options.sendClientReports = false
      options.enableAutoSessionTracking = false
      options.enableAutoBreadcrumbTracking = false
      options.enableNetworkTracking = false
      options.enableNetworkBreadcrumbs = false
      options.enableCaptureFailedRequests = false
      options.enableAutoPerformanceTracing = false
      options.enableAppHangTracking = false
      options.enableWatchdogTerminationTracking = false
      options.enableMetricKit = false
      options.enableLogs = false
      options.enableMetrics = false
      options.attachScreenshot = false
      options.attachViewHierarchy = false
      options.beforeSend = { event in
        guard self.isEnabled,
              CrashReportTransport.gate.isOpen(key),
              let exceptions = event.exceptions, !exceptions.isEmpty,
              !exceptions.contains(where: {
                $0.type?.contains("Unhandled JS Exception") == true
                  || $0.value?.contains("ExceptionsManager.reportException") == true
              }) else { return nil }
        for exception in exceptions {
          exception.value = "Native crash"
          exception.mechanism?.desc = nil
          exception.mechanism?.data = nil
        }
        event.user = nil
        event.request = nil
        event.message = nil
        event.error = nil
        event.extra = nil
        event.tags = nil
        event.breadcrumbs = nil
        event.transaction = nil
        event.serverName = nil
        event.context = event.context?.filter { $0.key == "os" }
        return event
      }
    }
  }
}

// Sentry can create another task while closing its queue. Keep its session
// valid and let a session-specific gate cancel late tasks before they reach HTTPS.
private final class CrashReportTransport: URLProtocol, @unchecked Sendable {
  static let gate = CrashUploadGate()
  private static let keyHeader = "X-HowULiking-Crash-Session"
  private var uploadTask: URLSessionDataTask?

  static func session(for key: String) -> URLSession {
    gate.open(key)
    let configuration = URLSessionConfiguration.ephemeral
    configuration.protocolClasses = [CrashReportTransport.self]
    configuration.httpAdditionalHeaders = [keyHeader: key]
    return URLSession(configuration: configuration)
  }

  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

  override func startLoading() {
    var outgoing = request
    let key = outgoing.value(forHTTPHeaderField: Self.keyHeader)
    outgoing.setValue(nil, forHTTPHeaderField: Self.keyHeader)
    uploadTask = Self.gate.send(outgoing, key: key) { [weak self] data, response, error in
      guard let self else { return }
      guard let response, error == nil else {
        client?.urlProtocol(self, didFailWithError: error ?? URLError(.badServerResponse))
        return
      }
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      if let data { client?.urlProtocol(self, didLoad: data) }
      client?.urlProtocolDidFinishLoading(self)
    }
    if uploadTask == nil { client?.urlProtocol(self, didFailWithError: URLError(.cancelled)) }
  }

  override func stopLoading() { uploadTask?.cancel() }
}

private final class CrashUploadGate: @unchecked Sendable {
  private let lock = NSLock()
  private let tasks = NSHashTable<URLSessionDataTask>.weakObjects()
  private let transport: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpShouldSetCookies = false
    return URLSession(configuration: configuration)
  }()
  private var activeKey: String?

  func open(_ key: String) { lock.withLock { activeKey = key } }

  func isOpen(_ key: String) -> Bool { lock.withLock { activeKey == key } }

  func withdraw() {
    let outstanding = lock.withLock {
      activeKey = nil
      let outstanding = tasks.allObjects
      tasks.removeAllObjects()
      return outstanding
    }
    outstanding.forEach { $0.cancel() }
  }

  func send(_ request: URLRequest, key: String?,
            completion: @escaping @Sendable (Data?, URLResponse?, Error?) -> Void) -> URLSessionDataTask? {
    lock.withLock {
      guard let key, key == activeKey else { return nil }
      let task = transport.dataTask(with: request, completionHandler: completion)
      tasks.add(task)
      task.resume()
      return task
    }
  }
}
