import AuthenticationServices
import SwiftUI

/// Present in a sheet. Start and finish run only against the app's own
/// backend. Closing the sheet discards the in-memory email binding.
public struct KeyringSignIn: View {
    @Environment(\.authorizationController) private var controller
    @Environment(\.dismiss) private var dismiss
    @State private var request: KeyringRequest?
    @State private var email = ""
    @State private var binding: String?
    @State private var code = ""
    @State private var busy = false
    @State private var message: String?
    @State private var operation: Task<Void, Never>?
    public enum Purpose: Sendable {
        case signIn, owner, signInOrCreate, link
    }
    private let purpose: Purpose
    private let app: String
    private let domain: String?
    private let callback: URL
    private let start: @MainActor () async throws -> URL
    private let finish: @MainActor (URL) async throws -> Void
    private let alternative: (@MainActor () -> Void)?

    public init(app: String, passkeyDomain: String?, callback: URL, purpose: Purpose = .signIn,
                start: @escaping @MainActor () async throws -> URL,
                finish: @escaping @MainActor (URL) async throws -> Void,
                alternative: (@MainActor () -> Void)? = nil) {
        self.purpose = purpose
        self.app = app
        self.domain = passkeyDomain
        self.callback = callback
        self.start = start
        self.finish = finish
        self.alternative = alternative
    }

    public var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "person.badge.key").font(.largeTitle).foregroundStyle(.tint)
                .accessibilityHidden(true)
            Text(purpose == .link ? "Link your \(app) account" : "Sign in to \(app)").font(.title2.bold())
            if let request {
                let profile = request.scope.contains("profile")
                let offline = request.scope.contains("offline_access")
                if binding == nil {
                    switch purpose {
                    case .owner: Text("Only the owner can sign in. New accounts are closed.")
                    case .link: Text("Use the same email as your existing account. You’ll confirm the link next.")
                    case .signInOrCreate: Text("New here? Verify your email to create a separate \(app) account.")
                    case .signIn: Text("Use a linked account. For a new account, choose Other sign-in options.")
                    }
                }
                if binding == nil {
                Text("By signing in, you allow \(app) to receive your Keyring account ID and verified email" +
                     (profile ? ", name, photo and sign-in methods" : "") +
                     (offline ? " and to stay signed in." : "."))
                    .font(.callout).foregroundStyle(.secondary)
                }
                if let binding {
                    Text("Enter the eight-digit code sent to \(email).").privacySensitive()
                    KeyringCodeField(code: $code) { digits in
                        run {
                            defer { code = "" }
                            let result = try await request.verify(email: email, binding: binding, code: digits)
                            try await complete(result)
                        }
                    }
                    Text("The code submits automatically.").font(.footnote).foregroundStyle(.secondary)
                    Button("Change email or request another code") {
                        self.binding = nil
                        message = nil
                        code = ""
                    }
                } else {
                    if let domain {
                        Button {
                            run {
                                let challenge = try await request.options()
                                let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: domain)
                                let assertion = provider.createCredentialAssertionRequest(challenge: try challenge.bytes(for: domain))
                                assertion.userVerificationPreference = .required
                                let result = try await controller.performRequest(assertion)
                                guard case .passkeyAssertion(let key) = result else { throw KeyringError.invalid }
                                try Task.checkCancellation()
                                try await complete(request.verify(key, id: challenge.id))
                            }
                        } label: {
                            Label("Use a passkey", systemImage: "person.badge.key").frame(maxWidth: .infinity)
                        }.buttonStyle(.borderedProminent)
                        Divider()
                    }
                    TextField("Email address", text: $email)
                        .textContentType(.emailAddress)
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        #endif
                        .privacySensitive()
                    Button("Email me a code") {
                        run {
                            email = email.trimmingCharacters(in: .whitespacesAndNewlines)
                            binding = try await request.send(email: email)
                        }
                    }.buttonStyle(.bordered).disabled(!email.contains("@") || email.count > 254)
                }
            }
            if busy { ProgressView().controlSize(.small).accessibilityLabel("Signing in") }
            if let message {
                Text(message).font(.callout).foregroundStyle(.secondary)
                Button("Start again") { restart() }
            }
            if let alternative { Button("Other sign-in options") { alternative() } }
            Button("Cancel", role: .cancel) { dismiss() }
        }
        .fixedSize(horizontal: false, vertical: true)
        .multilineTextAlignment(.center)
        .textFieldStyle(.roundedBorder)
        .controlSize(.large)
        .frame(maxWidth: 345)
        .padding(24)
        .disabled(busy)
        .interactiveDismissDisabled(busy)
        #if os(macOS)
        .frame(width: 404)
        #endif
        .onAppear { if request == nil { restart() } }
        .onDisappear { operation?.cancel() }
    }

    private func restart() {
        run {
            request = nil
            code = ""
            binding = nil
            request = try await KeyringRequest(authorization: start(), callback: callback)
        }
    }

    private func complete(_ url: URL) async throws {
        try Task.checkCancellation()
        try await finish(url)
        dismiss()
    }

    private func run(_ action: @escaping @MainActor () async throws -> Void) {
        guard !busy else { return }
        busy = true
        message = nil
        operation = Task { @MainActor in
            defer { busy = false; operation = nil }
            do { try await action() }
            catch is CancellationError { }
            catch ASAuthorizationError.canceled { }
            catch KeyringError.limited { message = "Too many attempts. Please wait before trying again." }
            catch KeyringError.verification where binding != nil {
                code = ""
                message = "Check the code or request a new one."
            }
            catch { message = "Couldn’t finish signing in. Try again or use another method." }
        }
    }
}


enum EmailDigits {
    static func parse(_ input: String) -> String {
        String(input.filter { $0.isASCII && $0.isNumber }.prefix(8))
    }
}

/// One focus target and one system AutoFill field. The eight cells are visual only.
private struct KeyringCodeField: View {
    @Binding var code: String
    let submit: (String) -> Void
    @FocusState private var focused: Bool

    var body: some View {
        let digits = Array(code)
        TextField("", text: Binding(get: { code }, set: { raw in
            let next = EmailDigits.parse(raw)
            guard next != code else { return }
            code = next
            if next.count == 8 { submit(next) }
        }))
        .textFieldStyle(.plain)
        .textContentType(.oneTimeCode)
        .autocorrectionDisabled()
        #if os(iOS)
        .keyboardType(.numberPad)
        #endif
        .focused($focused)
        .accessibilityLabel("Eight-digit email code")
        .frame(height: 48)
        .foregroundStyle(.clear)
        .tint(.clear)
        .overlay {
            HStack(spacing: 5) {
                ForEach(0..<8, id: \.self) { index in
                    Text(index < digits.count ? String(digits[index]) : " ")
                        .font(.title3.monospacedDigit().weight(.medium))
                        .frame(maxWidth: .infinity, minHeight: 46)
                        .background(.background, in: RoundedRectangle(cornerRadius: 8))
                        .overlay {
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(focused && index == digits.count ? Color.accentColor : .secondary.opacity(0.5),
                                        lineWidth: focused && index == digits.count ? 2 : 1)
                        }
                }
            }
            .accessibilityHidden(true)
            .allowsHitTesting(false)
        }
        .privacySensitive()
        .onAppear { focused = true }
    }
}
