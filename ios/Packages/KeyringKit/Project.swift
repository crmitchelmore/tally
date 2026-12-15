import ProjectDescription
let project = Project(
    name: "KeyringKit",
    targets: [
        .target(name: "KeyringKit", destinations: .iOS, product: .framework,
                bundleId: "app.tally.ios.keyringkit", deploymentTargets: .iOS("17.0"),
                infoPlist: .default, sources: ["Sources/**"])
    ]
)
