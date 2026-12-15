import SwiftUI
import TallyDesign
import TallyFeatureAuth
import TallyFeatureChallenges
import TallyCore
import ClerkKit
import Sentry

/// Appearance mode preference
enum AppearanceMode: String, CaseIterable, Identifiable {
    case system = "system"
    case light = "light"
    case dark = "dark"
    
    var id: String { rawValue }
    
    var label: String { rawValue.capitalized }
    
    var colorScheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }
}

/// Centralized app settings for shared state
@MainActor
class AppSettings: ObservableObject {
    @AppStorage("appearanceMode") var appearanceMode: AppearanceMode = .system
}

@main
struct TallyApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @State private var showPrivacyChoice = false
    @StateObject private var appSettings = AppSettings()
    
    init() {
        if CommandLine.arguments.contains("--uitesting") {
            if CommandLine.arguments.contains("--privacy-testing") {
                UserDefaults.standard.removeObject(forKey: PrivacyPreferences.choiceKey)
            } else { PrivacyPreferences().save(analytics: false, diagnostics: false) }
        }
        LegacyWorkspace.preserve(cachedAccountID: KeychainService.subject(of: KeychainService.shared.retrieveToken()))
        Analytics.configure()
        Diagnostics.applyPrivacyChoice()
        // Clerk 1.x requires configure() before Clerk.shared is read (environment injection below).
        Clerk.configure(publishableKey: Configuration.clerkPublishableKey)

        // Register background refresh tasks on app launch
        BackgroundRefreshManager.shared.registerBackgroundTasks()
    }
    
    var body: some Scene {
        WindowGroup {
            AuthRootView { workspace in
                AppView(workspace: workspace)
                    .alert("Add Keyring sign-in?", isPresented: Binding(
                        get: { !showPrivacyChoice && PrivacyPreferences().hasChosen && AuthManager.shared.offersKeyring },
                        set: { if !$0 { AuthManager.shared.dismissKeyring() } }
                    )) {
                        Button("Continue on the web") {
                            if let url = URL(string: "https://tally-tracker.app/app/settings?keyring=connect") {
                                openURL(url)
                            }
                        }
                        Button("Not now", role: .cancel) {}
                    } message: {
                        Text("Sign in to the same Tally account in your browser, then verify your email with Keyring. Your history and this app’s sign-in stay the same. You can also do this later in Tally’s web settings.")
                    }
                    .task {
                        showPrivacyChoice = !PrivacyPreferences().hasChosen &&
                            (!CommandLine.arguments.contains("--uitesting") || CommandLine.arguments.contains("--privacy-testing"))
                    }
                    .sheet(isPresented: $showPrivacyChoice) { PrivacyChoicesView() }
            } signedOut: {
                // Signed-out content
                SignInView()
            }
            .onChange(of: AuthManager.shared.workspace, initial: true) { _, workspace in
                if workspace == nil || workspace == .guest {
                    WidgetDataSyncService.shared.clearWidgetData()
                }
            }
            .environment(Clerk.shared)
            .environmentObject(appSettings)
            .preferredColorScheme(appSettings.appearanceMode.colorScheme)

        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .background {
                Analytics.flush()
                // Schedule background refresh when app goes to background
                if AuthManager.shared.isAuthenticated && !AuthManager.shared.isLocalOnlyMode {
                    BackgroundRefreshManager.shared.scheduleBackgroundRefresh()
                }
            }
        }
    }
}
