// swift-tools-version:6.0
import PackageDescription

// GuardKit: the harness-level source guard for the AFB iOS app.
// OIKit wraps the oi-kit UniFFI bindings; run ios/scripts/build-oikit.sh first.
let package = Package(
    name: "GuardKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "GuardKit", targets: ["GuardKit"]),
        .library(name: "OIKit", targets: ["OIKit"]),
    ],
    targets: [
        .binaryTarget(name: "oi_kitFFI", path: "../../OIKit/OIKitFFI.xcframework"),
        .target(
            name: "OIKit",
            dependencies: ["oi_kitFFI"],
            path: "Sources/OIKit",
            swiftSettings: [.swiftLanguageMode(.v5)],
            linkerSettings: [.linkedFramework("SystemConfiguration"), .linkedFramework("Security")]
        ),
        .target(
            name: "GuardKit",
            dependencies: ["OIKit"],
            path: "Sources/GuardKit",
            resources: [.process("Resources")]
        ),
        .executableTarget(
            name: "guard-demo",
            dependencies: ["GuardKit"],
            path: "Sources/guard-demo"
        ),
        .testTarget(
            name: "GuardKitTests",
            dependencies: ["GuardKit"],
            path: "Tests/GuardKitTests",
            resources: [.copy("Fixtures")]
        ),
    ]
)
