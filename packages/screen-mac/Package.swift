// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "krill-screen",
  platforms: [.macOS(.v15)],
  targets: [
    // Pure logic that never touches the screen or input.
    .target(name: "KrillScreenCore"),
    .executableTarget(name: "krill-screen", dependencies: ["KrillScreenCore"]),
    .executableTarget(name: "pitter-control", dependencies: ["KrillScreenCore"]),
    .testTarget(name: "ControlTests", dependencies: ["pitter-control"]),
    .testTarget(name: "KrillScreenCoreTests", dependencies: ["KrillScreenCore"]),
  ],
  swiftLanguageModes: [.v5]
)
