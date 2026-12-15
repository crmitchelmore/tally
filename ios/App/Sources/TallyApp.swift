import SwiftUI
import TallyDesign
import TallyFeatureAuth
import TallyFeatureChallenges
import TallyCore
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
    @State private var linkAccount: String?
    @State private var pendingLink: PendingKeyringLink?
    @State private var showReview = false
    @State private var linkResult: String?
    @State private var linkSucceeded = false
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

        // Register background refresh tasks on app launch
        BackgroundRefreshManager.shared.registerBackgroundTasks()
    }
    
    private func openWebLink() {
        if let url = URL(string: "https://tally-tracker.app/app/settings?keyring=connect") { openURL(url) }
    }

    var body: some Scene {
        WindowGroup {
            AuthRootView { workspace in
                AppView(workspace: workspace)
                    .alert("Add Keyring sign-in?", isPresented: Binding(
                        get: { !showPrivacyChoice && PrivacyPreferences().hasChosen && AuthManager.shared.offersKeyring },
                        set: { if !$0 { AuthManager.shared.dismissKeyring() } }
                    )) {
                        if AuthManager.shared.canLinkNatively {
                            Button("Continue in Tally") {
                                linkAccount = AuthManager.shared.currentUser?.id
                            }
                        }
                        Button("Continue on the web") { openWebLink() }
                        Button("Not now", role: .cancel) {}
                    } message: {
                        Text("Verify the same email with Keyring, then confirm the link. Your tallies and original sign-in stay available.")
                    }
                    .sheet(isPresented: Binding(get: { linkAccount != nil }, set: { if !$0 { linkAccount = nil } }),
                           onDismiss: { showReview = pendingLink != nil }) {
                        if let id = linkAccount {
                            NativeKeyring(linking: id, onReview: { pendingLink = $0 }) {
                                linkAccount = nil
                                openWebLink()
                            }
                        }
                    }
                    .alert("Link this Tally account?", isPresented: $showReview, presenting: pendingLink) { pending in
                        Button("Link account") {
                            pendingLink = nil
                            Task {
                                do {
                                    try await pending.confirm()
                                    linkSucceeded = true
                                    linkResult = "Keyring is linked. Your tallies stay in this account."
                                } catch {
                                    linkSucceeded = false
                                    linkResult = "Couldn’t verify the link. Check your connection and Tally’s web settings before trying again."
                                }
                            }
                        }
                        Button("Cancel", role: .cancel) { pendingLink = nil }
                    } message: { pending in
                        Text("Add Keyring sign-in for \(pending.email)? Your original sign-in will still work.")
                    }
                    .alert("Keyring", isPresented: Binding(get: { linkResult != nil }, set: { if !$0 { linkResult = nil } })) {
                        if linkSucceeded {
                            Button("Manage Tally passkeys") {
                                if let url = URL(string: "https://tally.mitchelmore.uk/") { openURL(url) }
                            }
                        }
                        Button("Done", role: .cancel) { linkResult = nil }
                    } message: { Text(linkResult ?? "") }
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
