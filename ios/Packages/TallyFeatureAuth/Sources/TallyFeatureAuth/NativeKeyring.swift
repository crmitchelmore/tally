import SwiftUI
import Foundation
import TallyCore
import KeyringKit
import ClerkKit

private let endpoint = URL(string: "https://tally-tracker.app/auth/keyring/native")!

public struct KeyringAvailability: Decodable, Sendable {
    public let enabled: Bool
    let login: Bool

    public static func current() async -> KeyringAvailability? {
        guard Configuration.apiBaseURL == "https://tally-tracker.app" else { return nil }
        return try? await KeyringTransport.send(URLRequest(url: endpoint))
    }
}

private struct Reply: Decodable, Sendable {
    var transaction: String?
    var authorization: URL?
    var email: String?
    var ticket: String?
    var linked: Bool?
}

/// A link has two independent proofs and a final, explicit confirmation.
/// The SDK holds only the opaque short-lived transaction in the sheet.
public struct PendingKeyringLink: Identifiable {
    public let id = UUID()
    public let email: String
    public let confirm: @MainActor () async throws -> Void
}

public struct NativeKeyring: View {
    private let account: String?
    private let fallback: @MainActor () -> Void
    @State private var transaction: String?
    private let onReview: (@MainActor (PendingKeyringLink) -> Void)?

    public init(linking account: String?, onReview: (@MainActor (PendingKeyringLink) -> Void)? = nil,
                fallback: @escaping @MainActor () -> Void) {
        self.account = account
        self.onReview = onReview
        self.fallback = fallback
    }

    public var body: some View {
        KeyringSignIn(app: "Tally", passkeyDomain: "tally.mitchelmore.uk",
                      callback: URL(string: "https://tally-tracker.app/auth/keyring/callback")!,
                      purpose: account == nil ? .signIn : .link) {
            let result = try await send(["action": "start"])
            guard let url = result.authorization, let sealed = result.transaction else { throw KeyringError.invalid }
            transaction = sealed
            return url
        } finish: { url in
            guard let transaction else { throw KeyringError.invalid }
            let result = try await send(["action": "finish", "callback": url.absoluteString, "transaction": transaction])
            if account != nil {
                guard let email = result.email, let confirmation = result.transaction, let onReview else {
                    throw KeyringError.invalid
                }
                onReview(PendingKeyringLink(email: email) {
                    let reply = try await send(["action": "confirm", "transaction": confirmation])
                    guard reply.linked == true else { throw KeyringError.invalid }
                })
            } else {
                guard let ticket = result.ticket else { throw KeyringError.invalid }
                let manager = AuthManager.shared
                let clerk = manager.prepareForSignIn()
                guard clerk.session == nil else { throw KeyringError.invalid }
                let signIn = try await clerk.auth.signInWithTicket(ticket)
                guard signIn.status == .complete, let session = signIn.createdSessionId else { throw KeyringError.invalid }
                if clerk.session?.id != session { try await clerk.auth.setActive(sessionId: session) }
                guard clerk.session?.id == session else { throw KeyringError.invalid }
                // AuthRootView observes Clerk and refreshes the active workspace.
            }
        } alternative: {
            fallback()
        }
    }

    private func send(_ body: [String: String]) async throws -> Reply {
        guard Configuration.apiBaseURL == "https://tally-tracker.app" else { throw KeyringError.invalid }
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(body)
        let manager = AuthManager.shared
        if let account {
            guard manager.currentUser?.id == account, let token = await manager.refreshToken(),
                  manager.currentUser?.id == account else { throw KeyringError.invalid }
            request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        } else if manager.currentUser != nil || manager.isLocalOnlyMode { throw KeyringError.invalid }
        let reply: Reply = try await KeyringTransport.send(request)
        guard manager.currentUser?.id == account else { throw KeyringError.invalid }
        return reply
    }
}
