import SwiftUI
import TallyCore
import TallyDesign
import ClerkKit
import ClerkKitUI

/// Sign-in screen for unauthenticated users
public struct SignInView: View {
    @Bindable private var authManager = AuthManager.shared
    @State private var showAuthView = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    
    public init() {}
    
    public var body: some View {
        ZStack {
            // Paper background
            Color.tallyPaper
                .ignoresSafeArea()
            
            VStack(spacing: TallySpacing.xl) {
                Spacer()
                
                // Logo / brand area
                VStack(spacing: TallySpacing.md) {
                    // Tally mark as logo
                    TallyMarkView(count: 5)
                        .frame(width: 80, height: 80)
                        .accessibilityLabel("Tally logo")
                    
                    Text("Tally")
                        .font(.tallyDisplayMedium)
                        .foregroundColor(.tallyInk)
                    
                    Text("Track what matters")
                        .font(.tallyBodyMedium)
                        .foregroundColor(.tallyInkSecondary)
                }
                
                Spacer()
                
                // Workspace choice
                VStack(spacing: TallySpacing.md) {
                    Button {
                        authManager.enableOfflineMode()
                    } label: {
                        Text("Continue without an account")
                            .font(.tallyLabelLarge)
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
                            showAuthView = true
                        }
                    } label: {
                        Text("Sign in")
                            .font(.tallyLabelLarge)
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                    .tint(.tallyInk)
                    .accessibilityIdentifier("sign-in-button")

                    Text("Guest tallies stay on this device. Sign in to access your account tallies.")
                        .font(.tallyBodySmall)
                        .foregroundColor(.tallyInkSecondary)
                        .multilineTextAlignment(.center)
                }
                .padding(.horizontal, TallySpacing.xl)
                .padding(.bottom, TallySpacing.xxl)
            }
        }
        .sheet(isPresented: $showAuthView) {
            if let clerk = authManager.clerk {
                AuthView()
                    .environment(clerk)
                    .presentationDragIndicator(.visible)
            }
        }
    }
}

#Preview {
    SignInView()
}
