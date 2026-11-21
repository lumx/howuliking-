Pod::Spec.new do |s|
  s.name = 'CrashPrivacy'
  s.version = '1.0.0'
  s.summary = 'On-device consent and transport for mobile crash reports'
  s.description = s.summary
  s.license = { :type => 'UNLICENSED' }
  s.author = 'how u liking?'
  s.homepage = 'https://howuliking.test'
  s.source = { :path => '.' }
  s.platforms = { :ios => '15.1' }
  s.swift_version = '5.0'
  s.source_files = '*.swift'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'RNSentry'
  # RNSentry stages its static XCFramework for the app but CocoaPods does not
  # pass its framework search paths to pods that also import Sentry.
  # Keep the Cocoa SDK version and slice names in sync with RNSentry.podspec.
  framework = '$(PODS_ROOT)/sentry-xcframeworks/9.29.3/Sentry.xcframework'
  s.pod_target_xcconfig = {
    'FRAMEWORK_SEARCH_PATHS[sdk=iphoneos*]' => %Q{$(inherited) "#{framework}/ios-arm64_arm64e"},
    'FRAMEWORK_SEARCH_PATHS[sdk=iphonesimulator*]' => %Q{$(inherited) "#{framework}/ios-arm64_x86_64-simulator"}
  }
end
