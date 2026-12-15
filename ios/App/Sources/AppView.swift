import SwiftUI
import TallyDesign
import TallyCore
import TallyFeatureChallenges

/// Personal goals and settings. Community is unavailable in this release.
struct AppView: View {
    let workspace: TallyWorkspace
    @State private var manager: ChallengesManager?
    @State private var showSettings = false

    var body: some View {
        Group {
            if let manager {
                HomeView(challengesManager: manager, onOpenSettings: { showSettings = true })
            } else {
                ProgressView()
            }
        }
        .onAppear {
            if manager == nil { manager = ChallengesManager(workspace: workspace) }
        }
        .tint(.tallyAccent)
        .sheet(isPresented: $showSettings) {
            if let manager { SettingsView(manager: manager) }
        }
    }
}

#Preview {
    AppView(workspace: .guest)
}
