import SwiftUI
import TallyDesign
import TallyFeatureAuth
import TallyFeatureAPIClient
import TallyFeatureChallenges

/// Settings view accessible from user profile
struct SettingsView: View {
    let manager: ChallengesManager
    @Environment(\.dismiss) private var dismiss
    @Bindable private var authManager = AuthManager.shared
    @EnvironmentObject private var appSettings: AppSettings
    @State private var showPrivacyChoices = false
    @State private var showExportSheet = false
    @State private var showImportPicker = false
    @State private var showDeleteConfirm = false
    @State private var isExporting = false
    @State private var isImporting = false
    @State private var exportedData: ExportDataResponse?
    @State private var alertMessage: String?
    @State private var showAlert = false
    @State private var showSignOutConfirm = false
    @State private var showDeleteAllConfirm = false
    @State private var isDeletingAll = false
    
    var body: some View {
        NavigationStack {
            List {
                Section("Privacy") {
                    Button("Analytics & crash reports") { showPrivacyChoices = true }
                    Link("Privacy policy", destination: URL(string: "https://tally-tracker.thinkplay.chatgpt.site/privacy")!)
                    Link("Delete your account", destination: URL(string: "https://tally-tracker.thinkplay.chatgpt.site/delete-account")!)
                    Link("Support", destination: URL(string: "https://tally-tracker.thinkplay.chatgpt.site/support")!)
                }

                // Data Management section
                Section {
                    // Export data
                    Button {
                        Task { await exportData() }
                    } label: {
                        Label {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Export Data")
                                    Text("Download your challenges and entries")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                if isExporting {
                                    ProgressView()
                                }
                            }
                        } icon: {
                            Image(systemName: "square.and.arrow.up")
                                .foregroundStyle(Color.tallyAccent)
                        }
                    }
                    .disabled(isExporting)
                    
                    // Import data
                    Button {
                        showImportPicker = true
                    } label: {
                        Label {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Import Data")
                                    Text("Restore from a backup file")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                if isImporting {
                                    ProgressView()
                                }
                            }
                        } icon: {
                            Image(systemName: "square.and.arrow.down")
                                .foregroundStyle(Color.tallySuccess)
                        }
                    }
                    .disabled(isImporting)
                    
                    // Delete local data (only in local-only mode)
                    if manager.isGuest {
                        Button(role: .destructive) {
                            showDeleteConfirm = true
                        } label: {
                            Label {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Delete Local Data")
                                    Text("Remove all local challenges and entries")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                            } icon: {
                                Image(systemName: "trash")
                                    .foregroundStyle(Color.tallyError)
                            }
                        }
                    }

                    // Delete all cloud data (only when authenticated)
                    if authManager.isAuthenticated && !manager.isGuest {
                        Button(role: .destructive) {
                            showDeleteAllConfirm = true
                        } label: {
                            Label {
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("Delete All Data")
                                        Text("Permanently remove all challenges and entries")
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    if isDeletingAll {
                                        ProgressView()
                                    }
                                }
                            } icon: {
                                Image(systemName: "trash")
                                    .foregroundStyle(Color.tallyError)
                            }
                        }
                        .disabled(isDeletingAll)
                    }
                } header: {
                    Text("Data")
                } footer: {
                    if manager.isGuest {
                        Text("Export creates a JSON file you can use to back up your local data.")
                    } else {
                        Text("Export creates a JSON file you can use to back up or transfer your data.")
                    }
                }
                
                // Account section - conditional based on auth state
                Section {
                    if manager.isGuest {
                        Button {
                            authManager.returnToSignIn()
                        } label: {
                            Label("Sign in to an account", systemImage: "person.circle")
                        }
                    } else if authManager.isAuthenticated {
                        // Authenticated mode: show user profile info only
                        if let user = authManager.currentUser {
                            VStack(alignment: .leading, spacing: 8) {
                                HStack(spacing: 12) {
                                    // User avatar
                                    if let imageUrl = user.imageUrl,
                                       let url = URL(string: imageUrl) {
                                        AsyncImage(url: url) { phase in
                                            switch phase {
                                            case .success(let image):
                                                image
                                                    .resizable()
                                                    .aspectRatio(contentMode: .fill)
                                            case .failure, .empty:
                                                placeholderAvatar
                                            @unknown default:
                                                placeholderAvatar
                                            }
                                        }
                                        .frame(width: 40, height: 40)
                                        .clipShape(Circle())
                                    } else {
                                        placeholderAvatar
                                    }
                                    
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(user.displayName)
                                            .font(.headline)
                                            .foregroundColor(.tallyInk)
                                        if let email = user.email {
                                            Text(email)
                                                .font(.caption)
                                                .foregroundColor(.tallyInkSecondary)
                                        }
                                    }
                                }
                            }
                            .padding(.vertical, 4)
                        }
                        
                        // Sign out button for authenticated users
                        Button(role: .destructive) {
                            showSignOutConfirm = true
                        } label: {
                            Label("Sign Out", systemImage: "rectangle.portrait.and.arrow.right")
                        }
                    }
                } header: {
                    Text("Account")
                } footer: {
                    if manager.isGuest {
                        Text("Guest tallies stay on this device. Choose “Continue without an account” to return to them.")
                    } else if authManager.isAuthenticated {
                        Text("Your account tallies will be available when you sign back in.")
                    }
                }
                
                // App info
                Section {
                    // Appearance setting
                    Picker(selection: $appSettings.appearanceMode) {
                        ForEach(AppearanceMode.allCases) { mode in
                            Text(mode.label).tag(mode)
                        }
                    } label: {
                        Label {
                            Text("Appearance")
                        } icon: {
                            Image(systemName: "circle.lefthalf.filled")
                                .foregroundStyle(Color.tallyAccent)
                        }
                    }
                    
                    HStack {
                        Text("Version")
                        Spacer()
                        Text(appVersion)
                            .foregroundStyle(.secondary)
                    }
                    
                    HStack {
                        Text("Build")
                        Spacer()
                        Text(buildNumber)
                            .foregroundStyle(.secondary)
                    }
                    
                    if let commit = gitCommit {
                        HStack {
                            Text("Commit")
                            Spacer()
                            Text(commit)
                                .foregroundStyle(.secondary)
                                .font(.system(.body, design: .monospaced))
                        }
                    }
                } header: {
                    Text("About")
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        dismiss()
                    }
                }
            }
            .sheet(isPresented: $showExportSheet) {
                if let data = exportedData {
                    ExportShareSheet(data: data)
                }
            }
            .fileImporter(
                isPresented: $showImportPicker,
                allowedContentTypes: [.json],
                allowsMultipleSelection: false
            ) { result in
                Task { await handleImport(result) }
            }
            .sheet(isPresented: $showPrivacyChoices) { PrivacyChoicesView() }
            .alert("Delete Local Data?", isPresented: $showDeleteConfirm) {
                Button("Delete Local Data", role: .destructive) {
                    Task { await deleteLocalData() }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("This removes guest tallies and entries from this device. You can export a backup first.")
            }
            .alert("Notice", isPresented: $showAlert) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(alertMessage ?? "")
            }
            .alert("Sign Out?", isPresented: $showSignOutConfirm) {
                Button("Cancel", role: .cancel) {}
                Button("Sign Out", role: .destructive) {
                    Task { await handleSignOut() }
                }
            } message: {
                Text("Your account tallies will be available when you sign back in.")
            }
            .alert("Delete All Data?", isPresented: $showDeleteAllConfirm) {
                Button("Cancel", role: .cancel) {}
                Button("Delete Everything", role: .destructive) {
                    Task { await deleteAllData() }
                }
            } message: {
                Text("This will permanently delete all your challenges, entries, and preferences. This cannot be undone.")
            }
        }
    }
    
    // MARK: - Version Info
    
    private var appVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
    }
    
    private var buildNumber: String {
        Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
    }
    
    private var gitCommit: String? {
        guard let commit = Bundle.main.infoDictionary?["GIT_COMMIT_SHA"] as? String else {
            return nil
        }
        let trimmed = commit.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
    
    // MARK: - Sign Out
    
    private func handleSignOut() async {
        await authManager.signOut()
        
        dismiss()
    }
    
    private var placeholderAvatar: some View {
        Circle()
            .fill(Color.tallyInkTertiary.opacity(0.2))
            .frame(width: 40, height: 40)
            .overlay {
                Image(systemName: "person.fill")
                    .font(.title3)
                    .foregroundColor(.tallyInkSecondary)
            }
    }
    
    // MARK: - Data Operations
    
    private func exportData() async {
        isExporting = true
        defer { isExporting = false }
        
        do {
            // For local-only mode, export from LocalChallengeStore
            // For synced mode, export from API
            let data: ExportDataResponse
            
            if manager.isGuest {
                data = ExportDataResponse(
                    version: "1.0",
                    exportedAt: ISO8601DateFormatter().string(from: Date()),
                    challenges: manager.challenges,
                    entries: manager.allEntries
                )
            } else if let api = manager.apiClient {
                data = try await api.exportData()
            } else { return }
            
            exportedData = data
            showExportSheet = true
        } catch {
            alertMessage = "Failed to export data: \(error.localizedDescription)"
            showAlert = true
        }
    }
    
    private func handleImport(_ result: Result<[URL], Error>) async {
        isImporting = true
        defer { isImporting = false }
        
        switch result {
        case .success(let urls):
            guard let url = urls.first else { return }
            
            do {
                guard url.startAccessingSecurityScopedResource() else {
                    alertMessage = "Could not access the selected file"
                    showAlert = true
                    return
                }
                defer { url.stopAccessingSecurityScopedResource() }
                
                let jsonData = try Data(contentsOf: url)
                let importData = try JSONDecoder().decode(ImportDataRequest.self, from: jsonData)
                
                if manager.isGuest {
                    manager.importGuestData(importData)
                    alertMessage = "Imported \(importData.challenges.count) challenges"
                    showAlert = true
                } else if let api = manager.apiClient {
                    let response = try await api.importData(importData)
                    alertMessage = "Imported \(response.imported.challenges) challenges and \(response.imported.entries) entries"
                    showAlert = true
                }
            } catch {
                alertMessage = "Failed to import data: \(error.localizedDescription)"
                showAlert = true
            }
            
        case .failure(let error):
            alertMessage = "Could not select file: \(error.localizedDescription)"
            showAlert = true
        }
    }
    
    private func deleteLocalData() async {
        guard manager.isGuest else { return }
        manager.clearLocalData()
        alertMessage = "All local data has been deleted"
        showAlert = true
    }
    
    private func deleteAllData() async {
        isDeletingAll = true
        defer { isDeletingAll = false }

        do {
            guard let api = manager.apiClient else { return }
            try await api.deleteAllData()
            alertMessage = "All data has been permanently deleted"
            showAlert = true
        } catch {
            alertMessage = "Failed to delete data: \(error.localizedDescription)"
            showAlert = true
        }
    }
    
}

// MARK: - Export Share Sheet

struct ExportShareSheet: View {
    let data: ExportDataResponse
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo: .largeTitle) private var iconSize: CGFloat = 64
    
    var body: some View {
        NavigationStack {
            VStack(spacing: TallySpacing.lg) {
                Image(systemName: "doc.text.fill")
                    .font(.system(size: iconSize))
                    .foregroundColor(Color.tallyAccent)
                
                Text("Export Ready")
                    .font(.tallyTitleMedium)
                    .foregroundColor(Color.tallyInk)
                
                Text("\(data.challenges.count) challenges, \(data.entries.count) entries")
                    .font(.tallyBodyMedium)
                    .foregroundColor(Color.tallyInkSecondary)
                
                if let jsonData = try? JSONEncoder().encode(data),
                   let jsonString = String(data: jsonData, encoding: .utf8) {
                    ShareLink(
                        item: jsonString,
                        subject: Text("Tally Export"),
                        message: Text("My Tally data export")
                    ) {
                        Label("Share", systemImage: "square.and.arrow.up")
                            .font(.tallyTitleSmall)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Color.tallyAccent)
                }
            }
            .padding()
            .navigationTitle("Export Data")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") {
                        dismiss()
                    }
                }
            }
        }
        .presentationDetents([.medium])
    }
}

#Preview {
    SettingsView(manager: ChallengesManager(workspace: .guest))
}
