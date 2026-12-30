import ProjectDescription

// Default Clerk publishable key (safe to embed - it's public)
// This is the prod Clerk instance (clerk.tally-tracker.app)
let defaultClerkKey = "pk_live_Y2xlcmsudGFsbHktdHJhY2tlci5hcHAk"
let defaultApiUrl = "https://tally-tracker.app"
let defaultSentryDsn = "https://74de5bd0151ef653cad5cae3070d4af0@o4510682832240640.ingest.de.sentry.io/4510687285805136"

// App Group for widget data sharing
let appGroupIdentifier = "group.app.tally-tracker.shared"

// Environment variables can override defaults via Tuist's Environment type
let clerkKey = Environment.clerkPublishableKey.getString(default: defaultClerkKey)
let apiUrl = Environment.apiBaseURL.getString(default: defaultApiUrl)
let sentryDsn = Environment.sentryDsn.getString(default: defaultSentryDsn)
let posthogKey = Environment.posthogKey.getString(default: "")
let posthogHost = Environment.posthogHost.getString(default: "https://eu.i.posthog.com")
let gitCommit = Environment.gitCommitSha.getString(default: "")

// CI signing settings (passed via environment, e.g., from GitHub Actions)
let teamId = Environment.developmentTeam.getString(default: "")
let provisioningProfile = Environment.provisioningProfileSpecifier.getString(default: "")
let codeSignIdentity = Environment.codeSignIdentity.getString(default: "")

// Determine signing style based on whether a provisioning profile is provided
let isManualSigning = !provisioningProfile.isEmpty

let project = Project(
    name: "App",
    targets: [
        .target(
            name: "App",
            destinations: .iOS,
            product: .app,
            bundleId: "app.tally.ios",
            deploymentTargets: .iOS("17.0"),
            infoPlist: .extendingDefault(
                with: [
                    "CFBundleDisplayName": "Tally",
                    "CFBundleName": "Tally",
                    "UILaunchScreen": [
                        "UIColorName": "",
                        "UIImageName": "",
                    ],
                    "UISupportedInterfaceOrientations": [
                        "UIInterfaceOrientationPortrait",
                        "UIInterfaceOrientationLandscapeLeft",
                        "UIInterfaceOrientationLandscapeRight"
                    ],
                    "UIApplicationSceneManifest": [
                        "UIApplicationSupportsMultipleScenes": false,
                        "UISceneConfigurations": [:]
                    ],
                    "UIBackgroundModes": ["fetch"],
                    "BGTaskSchedulerPermittedIdentifiers": ["com.tally.app.refresh"],
                    "NSSupportsLiveActivities": true,
                    "CLERK_PUBLISHABLE_KEY": "$(CLERK_PUBLISHABLE_KEY)",
                    "API_BASE_URL": "$(API_BASE_URL)",
                    "GIT_COMMIT_SHA": "$(GIT_COMMIT_SHA)",
                    "NSFaceIDUsageDescription": "Use Face ID to confirm your identity when signing in to Tally.",
                    "ITSAppUsesNonExemptEncryption": false,
                    "SENTRY_DSN": "$(SENTRY_DSN)",
                    "POSTHOG_KEY": "$(POSTHOG_KEY)",
                    "POSTHOG_HOST": "$(POSTHOG_HOST)"
                ]
            ),
            sources: ["Sources/**"],
            resources: ["Resources/**"],
            entitlements: .dictionary([
                "com.apple.developer.associated-domains": .array([
                    .string("webcredentials:tally.mitchelmore.uk")
                ]),
                "com.apple.developer.applesignin": .array([.string("Default")]),
                "com.apple.security.application-groups": .array([
                    .string(appGroupIdentifier)
                ])
            ]),
            dependencies: [
                .project(target: "TallyDesign", path: "../Packages/TallyDesign"),
                .project(target: "TallyCore", path: "../Packages/TallyCore"),
                .project(target: "TallyFeatureAuth", path: "../Packages/TallyFeatureAuth"),
                .project(target: "TallyFeatureAPIClient", path: "../Packages/TallyFeatureAPIClient"),
                .project(target: "TallyFeatureChallenges", path: "../Packages/TallyFeatureChallenges"),
                .project(target: "TallyFeatureTipJar", path: "../Packages/TallyFeatureTipJar"),
                .project(target: "TallyLiveActivity", path: "../Packages/TallyLiveActivity"),
                .project(target: "TallyWidgetShared", path: "../Packages/TallyWidgetShared"),
                .project(target: "TallyWidgetExtension", path: "../Packages/TallyWidgetExtension"),
                .external(name: "ClerkKit"),
                .external(name: "ClerkKitUI"),
                .external(name: "Sentry")
            ],
            settings: .settings(
                base: [
                    "ENABLE_PREVIEWS": "YES",
                    "CLERK_PUBLISHABLE_KEY": .init(stringLiteral: clerkKey),
                    "API_BASE_URL": .init(stringLiteral: apiUrl),
                    "SENTRY_DSN": .init(stringLiteral: sentryDsn),
                    "POSTHOG_KEY": .init(stringLiteral: posthogKey),
                    "POSTHOG_HOST": .init(stringLiteral: posthogHost),
                    "GIT_COMMIT_SHA": .init(stringLiteral: gitCommit)
                ],
                configurations: [
                    .debug(name: "Debug", settings: [
                        "CODE_SIGN_STYLE": "Automatic",
                        "DEVELOPMENT_TEAM": ""
                    ]),
                    .release(name: "Release", settings: isManualSigning ? [
                        "CODE_SIGN_STYLE": "Manual",
                        "DEVELOPMENT_TEAM": .init(stringLiteral: teamId),
                        "PROVISIONING_PROFILE_SPECIFIER": .init(stringLiteral: provisioningProfile),
                        "CODE_SIGN_IDENTITY": .init(stringLiteral: codeSignIdentity)
                    ] : [
                        "CODE_SIGN_STYLE": "Automatic",
                        "DEVELOPMENT_TEAM": .init(stringLiteral: teamId)
                    ])
                ]
            )
        ),
        .target(
            name: "AppTests",
            destinations: .iOS,
            product: .unitTests,
            bundleId: "app.tally.ios.tests",
            deploymentTargets: .iOS("17.0"),
            infoPlist: .default,
            sources: ["Tests/**"],
            dependencies: [
                .target(name: "App")
            ]
        ),
        .target(
            name: "AppUITests",
            destinations: .iOS,
            product: .uiTests,
            bundleId: "app.tally.ios.uitests",
            deploymentTargets: .iOS("17.0"),
            infoPlist: .default,
            sources: ["UITests/**"],
            dependencies: [
                .target(name: "App")
            ]
        )
    ]
)
