// swift-tools-version: 6.0
import PackageDescription
let package = Package(
    name: "KeyringKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "KeyringKit", targets: ["KeyringKit"])],
    targets: [
        .target(name: "KeyringKit"),
        .testTarget(name: "KeyringKitTests", dependencies: ["KeyringKit"])
    ]
)
