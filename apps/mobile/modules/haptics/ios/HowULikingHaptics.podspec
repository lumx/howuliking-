Pod::Spec.new do |s|
  s.name = 'HowULikingHaptics'
  s.version = '1.0.0'
  s.summary = 'Native in-app haptic patterns'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'how u liking?'
  s.homepage = 'https://howuliking.test'
  s.source = { :path => '.' }
  s.platforms = { :ios => '15.1' }
  s.swift_version = '5.0'
  s.source_files = '*.swift'
  s.framework = 'CoreHaptics'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
end
