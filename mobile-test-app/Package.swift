// swift-tools-version: 5.8
import PackageDescription

let package = Package(
    name: "MMPSDKLab",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [.library(name: "LabIntegration", targets: ["LabIntegration"])],
    targets: [
        .target(name: "AppsFlyerLib", path: "Doubles/AppsFlyerLib"),
        .target(name: "AdjustSdk", path: "Doubles/AdjustSdk"),
        .target(name: "BranchSDK", path: "Doubles/BranchSDK"),
        .target(name: "Singular", path: "Doubles/Singular"),
        .target(name: "LabIntegration", dependencies: ["AppsFlyerLib", "AdjustSdk", "BranchSDK", "Singular"], path: "Integration"),
        .testTarget(name: "LabTests", dependencies: ["LabIntegration"], path: "Tests"),
    ]
)
