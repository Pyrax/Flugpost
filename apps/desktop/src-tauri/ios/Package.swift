// swift-tools-version:5.9
import PackageDescription

/// What an iPhone does for the page. build.rs builds it, and tells where the library of Tauri is.
let package = Package(
  name: "flugpost-phone",
  platforms: [.iOS("17.4")],
  products: [
    .library(name: "flugpost-phone", type: .static, targets: ["flugpost-phone"])
  ],
  dependencies: [
    .package(name: "Tauri", path: Context.environment["DEP_TAURI_IOS_LIBRARY_PATH"] ?? "")
  ],
  targets: [
    .target(name: "flugpost-phone", dependencies: [.byName(name: "Tauri")], path: "Sources")
  ]
)
