Pod::Spec.new do |s|
  s.name = 'DeviceStorage'
  s.version = '1.0.0'
  s.summary = 'Atomic storage for Pitter device settings and drafts'
  s.author = 'Pitter'
  s.license = 'Proprietary'
  s.homepage = 'https://github.com/inho-team/pitter'
  s.source = { :git => 'https://github.com/inho-team/pitter.git' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
