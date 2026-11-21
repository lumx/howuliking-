Pod::Spec.new do |s|
  s.name = 'PhotoStorage'
  s.version = '1.0.0'
  s.summary = 'Local storage policy for private round photos'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'how u liking?'
  s.homepage = 'https://howuliking.test'
  s.source = { :path => '.' }
  s.platforms = { :ios => '15.1' }
  s.swift_version = '5.0'
  s.source_files = '*.swift'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
end
