import SwiftUI
import TallyCore
import ClerkKit
import os.log
import TallyFeatureAPIClient

private let logger = Logger(subsystem: "com.tally.app", category: "AuthManager")

/// Authentication state manager using Clerk
@MainActor
@Observable
public final class AuthManager: TokenRefresher {
    public static let shared = AuthManager()
    
    public private(set) var isLoading = true
    public private(set) var isAuthenticated = false
    public private(set) var isLocalOnlyMode = false
    public private(set) var currentUser: TallyUser?
    private var invitedAccount: String?
    public private(set) var canLinkNatively = false

    private struct ProvisionResult: Decodable {
        struct Account: Decodable { let clerkId: String }
        let user: Account
        let keyringMigration: Bool?
        let keyringNative: Bool?
    }

    public var offersKeyring: Bool {
        guard isAuthenticated, !isLoading, !isLocalOnlyMode,
              let id = invitedAccount, currentUser?.id == id else { return false }
        return true
    }

    public func dismissKeyring() {
        guard let id = invitedAccount else { return }
        UserDefaults.standard.set(Date().addingTimeInterval(7 * 86400), forKey: "tally.keyring.later." + id)
        invitedAccount = nil
    }
    public private(set) var error: AuthError?
    
    /// Key for storing offline mode preference
    private static let offlineModeKey = "tally.offlineMode"
    
    /// Whether user has chosen to use offline mode
    public var prefersOfflineMode: Bool {
        get { UserDefaults.standard.bool(forKey: Self.offlineModeKey) }
        set { UserDefaults.standard.set(newValue, forKey: Self.offlineModeKey) }
    }
    
    public private(set) var clerk: Clerk?

    /// Start the account SDK only for an existing session or an explicit sign-in.
    @discardableResult
    public func prepareForSignIn() -> Clerk {
        if let clerk { return clerk }
        let client = Clerk.configure(publishableKey: Configuration.clerkPublishableKey)
        clerk = client
        return client
    }
    
    private init() {
        // Set global token refresher for APIClient
        TallyFeatureAPIClient.tokenRefresher = self

        // Check for test reset flag
        if CommandLine.arguments.contains("--reset-offline-mode") {
            print("[AuthManager] Resetting offline mode for testing")
            UserDefaults.standard.removeObject(forKey: Self.offlineModeKey)
        }
        
        // Check for offline mode flag (for UI tests)
        if CommandLine.arguments.contains("--offline-mode") {
            print("[AuthManager] --offline-mode flag detected, enabling offline mode")
            prefersOfflineMode = true
        }
        
        // Check for clear data flag (for UI tests)
        let shouldSeedUITestData = CommandLine.arguments.contains("--uitesting")
        let shouldClearData = CommandLine.arguments.contains("--clear-data")

        isLocalOnlyMode = prefersOfflineMode
        let fixturePrefix = TallyWorkspace.guest.keyPrefix

        if shouldClearData {
            print("[AuthManager] Clearing all data for testing")
            // Clear challenges local store
            UserDefaults.standard.removeObject(forKey: "\(fixturePrefix).challenges.data")
            UserDefaults.standard.removeObject(forKey: "\(fixturePrefix).challenges.stats")
            UserDefaults.standard.removeObject(forKey: "\(fixturePrefix).challenges.pending")
            // Clear entries local store
            UserDefaults.standard.removeObject(forKey: "\(fixturePrefix).entries.data")
            UserDefaults.standard.removeObject(forKey: "\(fixturePrefix).entries.pending")
        }

        // Seed deterministic offline data for UI tests
        if shouldSeedUITestData && prefersOfflineMode && !shouldClearData {
            let hasChallenges = UserDefaults.standard.data(forKey: "\(fixturePrefix).challenges.data") != nil
            if !hasChallenges {
                let seedChallenges = [
                    Challenge(
                        id: "seed-challenge-1",
                        userId: "seed-user",
                        name: "Push-ups",
                        target: 1000,
                        timeframeType: .year,
                        startDate: "2026-01-01",
                        endDate: "2026-12-31",
                        color: "#D94343",
                        icon: "dumbbell.fill",
                        isPublic: false,
                        isArchived: false,
                        countType: .simple,
                        unitLabel: "reps",
                        createdAt: "2026-01-01T00:00:00Z",
                        updatedAt: "2026-01-01T00:00:00Z"
                    ),
                    Challenge(
                        id: "seed-challenge-2",
                        userId: "seed-user",
                        name: "Layout Test",
                        target: 5000,
                        timeframeType: .year,
                        startDate: "2026-01-01",
                        endDate: "2026-12-31",
                        color: "#3B82F6",
                        icon: "book.fill",
                        isPublic: false,
                        isArchived: false,
                        countType: .simple,
                        unitLabel: "pages",
                        createdAt: "2026-01-01T00:00:00Z",
                        updatedAt: "2026-01-01T00:00:00Z"
                    )
                ]

                let seedStats: [String: ChallengeStats] = [
                    "seed-challenge-1": ChallengeStats(
                        challengeId: "seed-challenge-1",
                        totalCount: 0,
                        remaining: 1000,
                        daysElapsed: 1,
                        daysRemaining: 364,
                        perDayRequired: 2.7,
                        currentPace: 0,
                        paceStatus: .none,
                        streakCurrent: 0,
                        streakBest: 0,
                        bestDay: nil,
                        dailyAverage: 0
                    ),
                    "seed-challenge-2": ChallengeStats(
                        challengeId: "seed-challenge-2",
                        totalCount: 0,
                        remaining: 5000,
                        daysElapsed: 1,
                        daysRemaining: 364,
                        perDayRequired: 13.7,
                        currentPace: 0,
                        paceStatus: .none,
                        streakCurrent: 0,
                        streakBest: 0,
                        bestDay: nil,
                        dailyAverage: 0
                    )
                ]

                let encoder = JSONEncoder()
                encoder.keyEncodingStrategy = .convertToSnakeCase
                if let data = try? encoder.encode(seedChallenges) {
                    UserDefaults.standard.set(data, forKey: "\(fixturePrefix).challenges.data")
                }
                if let data = try? encoder.encode(seedStats) {
                    UserDefaults.standard.set(data, forKey: "\(fixturePrefix).challenges.stats")
                }
            }
        }
    }
    
    /// Configure Clerk with the publishable key
    public func configure() async {
        print("[AuthManager] configure() called")
        
        // Check if user previously chose offline mode
        if prefersOfflineMode {
            print("[AuthManager] prefersOfflineMode is true, using local-only mode")
            isLocalOnlyMode = true
            isLoading = false
            return
        }
        
        guard Configuration.isConfigured else {
            // No auth configured - run in local-only mode
            print("[AuthManager] Configuration not set, using local-only mode")
            isLocalOnlyMode = true
            isLoading = false
            return
        }
        
        guard KeychainService.shared.hasToken else {
            isLoading = false
            return
        }
        let clerk = prepareForSignIn()
        do {
            _ = try await clerk.refreshClient()
            await updateAuthState()
        } catch {
            print("[AuthManager] Clerk error: \(error)")
            // A fresh launch must offer local tracking even if Clerk is unreachable.
            if !isLocalOnlyMode, clerk.user != nil { self.error = .clerkError(error) }
            isLoading = false
        }
    }
    
    /// Enable offline/local-only mode (user choice)
    public func enableOfflineMode() {
        Analytics.identify(nil)
        error = nil
        prefersOfflineMode = true
        isLocalOnlyMode = true
        isAuthenticated = false
        currentUser = nil
        isLoading = false
    }
    
    /// Return to the normal account chooser. Guest records remain on this device.
    public func returnToSignIn() {
        prefersOfflineMode = false
        isLocalOnlyMode = false
        error = nil
        isLoading = false
    }

    public var workspace: TallyWorkspace? {
        if isLocalOnlyMode { return .guest }
        if isAuthenticated, let id = currentUser?.id { return .account(id) }
        if isLoading, let id = KeychainService.subject(of: KeychainService.shared.retrieveToken()) {
            return .account(id)
        }
        return nil
    }

    /// Update local auth state from Clerk
    public func updateAuthState() async {
        guard !isLocalOnlyMode, let clerk else { return }
        isLoading = true
        invitedAccount = nil
        
        if let clerkUser = clerk.user {
            currentUser = TallyUser(
                id: clerkUser.id,
                email: clerkUser.primaryEmailAddress?.emailAddress,
                firstName: clerkUser.firstName,
                lastName: clerkUser.lastName,
                imageUrl: clerkUser.imageUrl
            )
            
            // Sync token to Keychain and provision user BEFORE marking as authenticated
            await syncTokenAndProvisionUser()
            guard !isLocalOnlyMode, clerk.user?.id == clerkUser.id else { return }
            isAuthenticated = true
            Analytics.identify(clerkUser.id)
            print("[AuthManager] isAuthenticated set to true")
        } else {
            print("[AuthManager] No clerk user found")
            isAuthenticated = false
            currentUser = nil
            Analytics.identify(nil)
            KeychainService.shared.deleteToken()
        }
        
        isLoading = false
    }
    
    /// Sync the session token to Keychain and call /api/v1/auth/user
    private func syncTokenAndProvisionUser() async {
        guard let clerk, let session = clerk.session else {
            print("[AuthManager] No clerk session available")
            logger.warning("No clerk session available")
            return
        }
        
        do {
            // Get the session token
            if let token = try await session.getToken(), !isLocalOnlyMode, session.id == clerk.session?.id {
                try KeychainService.shared.storeToken(token)
                print("[AuthManager] Token stored in Keychain")
                logger.info("Token stored in Keychain")
                
                // Provision user via API
                await provisionUser(token: token)
            } else {
                print("[AuthManager] No JWT in token result")
                logger.warning("No JWT in token result")
            }
        } catch {
            print("[AuthManager] Token sync error: \(error.localizedDescription)")
            logger.error("Token sync error: \(error.localizedDescription)")
            self.error = .tokenSyncFailed(error)
        }
    }
    
    /// Call POST /api/v1/auth/user to ensure user exists in backend
    private func provisionUser(token: String) async {
        let urlString = "\(Configuration.apiBaseURL)/api/v1/auth/user"
        print("[AuthManager] Provisioning user at \(urlString)")
        logger.info("Provisioning user at \(urlString)")
        
        guard let url = URL(string: urlString) else {
            return
        }
        
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            if let httpResponse = response as? HTTPURLResponse {
                print("[AuthManager] Provision response: \(httpResponse.statusCode)")
                logger.info("Provision response: \(httpResponse.statusCode)")
                if httpResponse.statusCode == 200,
                   Configuration.apiBaseURL == "https://tally-tracker.app",
                   let result = try? JSONDecoder().decode(ProvisionResult.self, from: data),
                   result.keyringMigration == true, result.user.clerkId == currentUser?.id,
                   result.user.clerkId == clerk?.user?.id {
                    let key = "tally.keyring.later." + result.user.clerkId
                    if (UserDefaults.standard.object(forKey: key) as? Date ?? .distantPast) <= Date() {
                        canLinkNatively = result.keyringNative == true
                        invitedAccount = result.user.clerkId
                    }
                }
                if !(200...299).contains(httpResponse.statusCode) {
                    self.error = .provisionFailed(httpResponse.statusCode)
                }
            }
        } catch {
            print("[AuthManager] Provision network error: \(error.localizedDescription)")
            logger.error("Provision network error: \(error.localizedDescription)")
            // Non-fatal: user may be offline
            self.error = .networkError(error)
        }
    }
    
    
    /// Refresh the session token from Clerk
    public func refreshToken() async -> String? {
        guard !isLocalOnlyMode, let clerk, let session = clerk.session else {
            logger.warning("No account session available for refresh")
            return nil
        }
        do {
            if let token = try await session.getToken(), !isLocalOnlyMode, session.id == clerk.session?.id {
                logger.info("Token refreshed successfully")
                try KeychainService.shared.storeToken(token)
                return token
            } else {
                logger.warning("No JWT in token refresh result")
            }
        } catch {
            logger.error("Token refresh error: \(error.localizedDescription)")
        }
        return nil
    }
    /// Sign out the current user - not used in iOS but kept for compatibility
    public func signOut() async {
        guard let clerk else { return }
        do {
            try await clerk.auth.signOut()
            isAuthenticated = false
            currentUser = nil
            Analytics.identify(nil)
            KeychainService.shared.deleteToken()
            error = nil
        } catch {
            self.error = .signOutFailed(error)
        }
    }
    
    /// Clear error state
    public func clearError() {
        error = nil
    }
}

public enum AuthError: Error, LocalizedError {
    case notConfigured
    case clerkError(Error)
    case tokenSyncFailed(Error)
    case provisionFailed(Int)
    case networkError(Error)
    case signOutFailed(Error)
    
    public var errorDescription: String? {
        switch self {
        case .notConfigured:
            return "App not configured. Please check your settings."
        case .clerkError(let error):
            return "Authentication error: \(error.localizedDescription)"
        case .tokenSyncFailed(let error):
            return "Failed to secure session: \(error.localizedDescription)"
        case .provisionFailed(let code):
            return "Server error (\(code)). Please try again."
        case .networkError:
            return "Network unavailable. Your data is safe offline."
        case .signOutFailed(let error):
            return "Sign out error: \(error.localizedDescription)"
        }
    }
    
    public var isNonFatal: Bool {
        switch self {
        case .networkError, .provisionFailed:
            return true
        default:
            return false
        }
    }
}
