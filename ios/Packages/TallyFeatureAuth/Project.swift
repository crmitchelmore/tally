import ProjectDescription

let project = Project(
    name: "TallyFeatureAuth",
    targets: [
        .target(
            name: "TallyFeatureAuth",
            destinations: .iOS,
            product: .framework,
            bundleId: "com.tally.feature.auth",
            deploymentTargets: .iOS("17.0"),
            infoPlist: .default,
            sources: ["Sources/**"],
            resources: ["Resources/PrivacyInfo.xcprivacy"],
            dependencies: [
                .project(target: "TallyCore", path: "../TallyCore"),
                .project(target: "KeyringKit", path: "../KeyringKit"),
                .project(target: "TallyDesign", path: "../TallyDesign"),
                .project(target: "TallyFeatureAPIClient", path: "../TallyFeatureAPIClient"),
                .external(name: "ClerkKit"),
                .external(name: "ClerkKitUI")
            ]
        ),
        .target(
            name: "TallyFeatureAuthTests",
            destinations: .iOS,
            product: .unitTests,
            bundleId: "com.tally.feature.auth.tests",
            deploymentTargets: .iOS("17.0"),
            infoPlist: .default,
            sources: ["Tests/**"],
            dependencies: [
                .target(name: "TallyFeatureAuth")
            ]
        )
    ]
)
