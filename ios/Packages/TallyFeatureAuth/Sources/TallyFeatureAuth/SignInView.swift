import SwiftUI
import TallyCore
import TallyDesign
import ClerkKit
import ClerkKitUI

/// Sign-in screen for unauthenticated users
public struct SignInView: View {
    @Bindable private var authManager = AuthManager.shared
    @State private var showAuthView = false
    @State private var useKeyring = false
    @State private var hasKeyring = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    
    public init() {}
    
    public var body: some View {
        ZStack {
            // Paper background
            Color.tallyPaper
                .ignoresSafeArea()
            
            GeometryReader { viewport in
                ScrollView {
                    workspaceChoice
                        .frame(maxWidth: 480)
                        .frame(maxWidth: .infinity, minHeight: viewport.size.height)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
        }
        .sheet(isPresented: $showAuthView) {
            if useKeyring {
                NativeKeyring(linking: nil) { useKeyring = false }
            } else if let clerk = authManager.clerk {
                VStack(spacing: TallySpacing.sm) {
                    if hasKeyring {
                        Button("Sign in with Keyring") { useKeyring = true }
                            .frame(minHeight: 44)
                            .tint(.tallyAccent)
                    }
                    AuthView().environment(clerk)
                }
                .task { hasKeyring = await KeyringAvailability.current()?.login == true }
                .presentationDragIndicator(.visible)
            }
        }
    }

    private var workspaceChoice: some View {
        VStack(spacing: TallySpacing.xl) {
            Spacer()

            // Logo / brand area
            VStack(spacing: TallySpacing.md) {
                // Tally mark as logo
                TallyMarkView(count: 5)
                    .frame(width: 80, height: 80)
                    .accessibilityHidden(true)

                Text("Tally")
                    .font(.system(.largeTitle, design: .rounded, weight: .semibold))
                    .foregroundColor(.tallyInk)

                Text("Track what matters")
                    .multilineTextAlignment(.center)
                    .font(.body)
                    .foregroundColor(.tallyInkSecondary)
            }

            Spacer()

            // Workspace choice
            VStack(spacing: TallySpacing.md) {
                Button {
                    authManager.enableOfflineMode()
                } label: {
                    Text("Continue without an account")
                        .font(.headline)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.borderedProminent)
                .tint(.tallyAccent)
                .accessibilityIdentifier("continue-offline-button")
                .accessibilityHint("Save tallies on this device")

                Button {
                    if authManager.prepareForSignIn().user != nil {
                        Task { await authManager.updateAuthState() }
                    } else {
                        useKeyring = false
                        showAuthView = true
                    }
                } label: {
                    Text("Sign in")
                        .font(.headline)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.bordered)
                .tint(.tallyInk)
                .accessibilityIdentifier("sign-in-button")

                Text("Guest tallies stay on this device. Sign in to access your account tallies.")
                    .font(.subheadline)
                    .foregroundColor(.tallyInkSecondary)
                    .multilineTextAlignment(.center)
            }
            .padding(.horizontal, TallySpacing.xl)
            .padding(.bottom, TallySpacing.xxl)
        }
    }
}

#Preview {
    SignInView()
}
