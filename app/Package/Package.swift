// swift-tools-version: 6.2
import Foundation
import PackageDescription

let resources = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
  .appendingPathComponent("Sources/Questions/Resources/Vendor/katex.js")
precondition(
  FileManager.default.fileExists(atPath: resources.path),
  "Run just app-resources before building the Swift package."
)

let strict: [SwiftSetting] = [.treatAllWarnings(as: .error)]
let package = Package(
  name: "LearningHarness",
  platforms: [.macOS("27.0")],
  products: [
    .library(name: "Session", targets: ["Session"]),
    .library(name: "Connection", targets: ["Connection"]),
    .library(name: "ShortcutKit", targets: ["ShortcutKit"]),
  ],
  dependencies: [
    .package(url: "https://github.com/apple/swift-openapi-generator", exact: "1.14.3"),
    .package(url: "https://github.com/apple/swift-openapi-runtime", exact: "1.13.3"),
    .package(url: "https://github.com/apple/swift-openapi-urlsession", exact: "1.4.0"),
    .package(url: "https://github.com/apple/swift-http-types", from: "1.0.0"),
  ],
  targets: [
    .target(
      name: "API",
      dependencies: [
        .product(name: "OpenAPIRuntime", package: "swift-openapi-runtime")
      ], plugins: [.plugin(name: "OpenAPIGenerator", package: "swift-openapi-generator")]
    ),
    .target(
      name: "Connection",
      dependencies: [
        "API",
        .product(name: "OpenAPIRuntime", package: "swift-openapi-runtime"),
        .product(name: "OpenAPIURLSession", package: "swift-openapi-urlsession"),
        .product(name: "HTTPTypes", package: "swift-http-types"),
      ], swiftSettings: strict
    ),
    .target(name: "ShortcutKit", swiftSettings: strict),
    .target(
      name: "Questions", dependencies: ["API", "ShortcutKit"], resources: [.copy("Resources")],
      swiftSettings: strict
    ),
    .target(
      name: "Session", dependencies: ["Connection", "Questions", "ShortcutKit"],
      swiftSettings: strict
    ),
    .testTarget(name: "ShortcutKitTests", dependencies: ["ShortcutKit"], swiftSettings: strict),
    .testTarget(
      name: "ConnectionTests",
      dependencies: [
        "Connection", "API",
        .product(name: "OpenAPIRuntime", package: "swift-openapi-runtime"),
        .product(name: "HTTPTypes", package: "swift-http-types"),
      ], swiftSettings: strict
    ),
    .target(
      name: "WebKitTestSupport", path: "Tests/WebKitTestSupport", swiftSettings: strict
    ),
    .testTarget(
      name: "QuestionsTests", dependencies: ["Questions", "ShortcutKit", "WebKitTestSupport"],
      swiftSettings: strict
    ),
    .testTarget(
      name: "SessionTests", dependencies: [
        "Session",
        "Questions",
        "Connection",
        "ShortcutKit",
        "WebKitTestSupport"
      ],
      swiftSettings: strict
    ),
  ],
  swiftLanguageModes: [.v6]
)
