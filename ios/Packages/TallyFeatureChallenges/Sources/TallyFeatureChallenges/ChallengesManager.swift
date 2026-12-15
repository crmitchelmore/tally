import Foundation
import SwiftUI
import TallyCore
import TallyDesign
import TallyFeatureAPIClient

/// Observable state manager for challenges with offline-first behavior
@MainActor
@Observable
public final class ChallengesManager {
    // MARK: - State
    
    /// Current list of challenges
    public private(set) var challenges: [Challenge] = []
    
    /// Stats for each challenge (keyed by challenge ID)
    public private(set) var stats: [String: ChallengeStats] = [:]
    
    /// Dashboard panel configuration (cached locally, synced to API)
    public private(set) var dashboardConfig: DashboardConfig = .default
    
    /// Overall sync state
    public private(set) var syncState: SyncState = .synced
    
    /// Loading state for initial fetch (only true when no cached data)
    public private(set) var isLoading: Bool = false
    
    /// Whether a background refresh is in progress (data shown, refreshing in background)
    public private(set) var isRefreshing: Bool = false
    
    /// Error message if something went wrong
    public private(set) var errorMessage: String?
    
    /// Whether we're currently connected to the network
    public private(set) var isOnline: Bool = true
    
    /// Bumps whenever entries change to refresh dependent views
    public private(set) var entriesVersion: Int = 0
    
    /// Server-provided dashboard stats (preferred over local aggregates)
    public private(set) var serverDashboardStats: DashboardStats?
    
    /// Server-provided personal records (preferred over local aggregates)
    public private(set) var serverPersonalRecords: PersonalRecords?
    
    /// Dashboard stats computed from all challenges
    /// Falls back to computing from local entries when server stats unavailable
    public var dashboardStats: DashboardStats? {
        if let serverStats = serverDashboardStats {
            return serverStats
        }
        
        // Compute local fallback from entries
        return computeLocalDashboardStats()
    }
    
    /// Compute dashboard stats from local entries when offline
    private func computeLocalDashboardStats() -> DashboardStats? {
        let entries = allEntries
        guard !entries.isEmpty else { return nil }
        
        // Compute total marks
        let totalMarks = entries.reduce(0) { $0 + $1.count }
        
        // Compute today's count
        let todayString = Self.fullDateFormatter.string(from: Date())
        let todayCount = entries
            .filter { $0.date == todayString }
            .reduce(0) { $0 + $1.count }
        
        // Compute best streak from local data
        // Group entries by date and check for consecutive days
        let entriesByDate = Dictionary(grouping: entries) { $0.date }
        let activeDates = Set(entriesByDate.keys)
        let bestStreak = computeBestStreak(from: activeDates)
        
        // Compute overall pace status from individual challenge stats
        let overallPaceStatus = computeOverallPaceStatus()
        
        // Compute best set and average set value from entries (single pass)
        var bestSet: DashboardStats.BestSet? = nil
        var totalSets = 0
        var setSum = 0
        for entry in entries {
            if let sets = entry.sets, !sets.isEmpty {
                for setVal in sets {
                    if setVal > (bestSet?.value ?? Int.min) {
                        bestSet = DashboardStats.BestSet(
                            value: setVal,
                            date: entry.date,
                            challengeId: entry.challengeId
                        )
                    }
                }
                totalSets += sets.count
                setSum += sets.reduce(0, +)
            }
        }
        let avgSetValue: Double? = totalSets > 0 ? Double(setSum) / Double(totalSets) : nil
        
        return DashboardStats(
            totalMarks: totalMarks,
            today: todayCount,
            bestStreak: bestStreak,
            overallPaceStatus: overallPaceStatus,
            bestSet: bestSet,
            avgSetValue: avgSetValue
        )
    }
    
    /// Compute best streak from a set of date strings (ISO format)
    private func computeBestStreak(from dateStrings: Set<String>) -> Int {
        guard !dateStrings.isEmpty else { return 0 }
        
        let calendar = Calendar.current
        let dates = dateStrings
            .compactMap { Self.fullDateFormatter.date(from: $0) }
            .sorted()
        
        guard !dates.isEmpty else { return 0 }
        
        var bestStreak = 1
        var currentStreak = 1
        
        for i in 1..<dates.count {
            let previousDate = dates[i - 1]
            let currentDate = dates[i]
            
            if let daysDiff = calendar.dateComponents([.day], from: previousDate, to: currentDate).day,
               daysDiff == 1 {
                currentStreak += 1
                bestStreak = max(bestStreak, currentStreak)
            } else if calendar.isDate(previousDate, inSameDayAs: currentDate) {
                // Same day, continue streak
            } else {
                currentStreak = 1
            }
        }
        
        return bestStreak
    }
    
    /// Compute overall pace status from individual challenge stats
    /// Only considers challenges that have started (not future challenges)
    private func computeOverallPaceStatus() -> PaceStatus {
        let startedChallenges = activeChallenges.filter { $0.hasStarted }
        let activeStats = startedChallenges.compactMap { stats[$0.id] }
        guard !activeStats.isEmpty else { return .none }
        
        var aheadCount = 0
        var onPaceCount = 0
        var behindCount = 0
        
        for stat in activeStats {
            switch stat.paceStatus {
            case .ahead: aheadCount += 1
            case .onPace: onPaceCount += 1
            case .behind: behindCount += 1
            case .none: break
            }
        }
        
        // Determine overall status based on majority; ties favor onPace
        if behindCount > aheadCount && behindCount > onPaceCount {
            return .behind
        } else if aheadCount > behindCount && aheadCount > onPaceCount {
            return .ahead
        } else if onPaceCount > 0 || aheadCount > 0 {
            return .onPace
        }
        return .none
    }
    
    /// Personal records computed from all challenges
    public var personalRecords: PersonalRecords? {
        serverPersonalRecords
    }
    
    /// All entries across all challenges
    public var allEntries: [Entry] {
        _ = entriesVersion
        return localEntryStore.loadEntries()
    }

    /// Entries for a specific challenge (sorted newest first)
    public func entries(for challengeId: String) -> [Entry] {
        _ = entriesVersion
        return localEntryStore.loadEntries(forChallenge: challengeId)
            .sorted { $0.date > $1.date }
    }
    
    // MARK: - Dependencies
    
    public let apiClient: APIClient?
    public var isGuest: Bool { apiClient == nil }
    private var deletedGuestEntries: [Entry] = []
    private let localStore: LocalChallengeStore
    private let localEntryStore: LocalEntryStore
    private let dashboardConfigDefaults: UserDefaults
    private let dashboardConfigKey: String
    private var isSyncingEntries = false
    private var needsEntrySync = false
    private var entryMutationVersion = 0
    private var deferredEntryFetches: Set<String> = []
    
    private static let fullDateFormatter = CalendarDay.formatter()
    
    private static let timestampFormatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()
    
    // MARK: - Initialization
    
    public convenience init(workspace: TallyWorkspace, defaults: UserDefaults = .standard) {
        let client: APIClient?
        switch workspace {
        case .guest: client = nil
        case .account(let id): client = APIClient(accountID: id)
        }
        self.init(apiClient: client,
                  localStore: LocalChallengeStore(defaults: defaults, keyPrefix: workspace.keyPrefix),
                  localEntryStore: LocalEntryStore(defaults: defaults, keyPrefix: workspace.keyPrefix),
                  dashboardConfigDefaults: defaults,
                  dashboardConfigKey: workspace.keyPrefix + ".dashboard.config")
    }

    public init(
        apiClient: APIClient? = .shared,
        localStore: LocalChallengeStore = .shared,
        localEntryStore: LocalEntryStore = .shared,
        dashboardConfigDefaults: UserDefaults = .standard,
        dashboardConfigKey: String = "tally.dashboard.config"
    ) {
        self.dashboardConfigKey = dashboardConfigKey
        self.apiClient = apiClient
        self.localStore = localStore
        self.localEntryStore = localEntryStore
        self.dashboardConfigDefaults = dashboardConfigDefaults
        
        // Load cached data immediately - this is synchronous
        self.challenges = localStore.loadChallenges()
        self.stats = localStore.loadStats()
        self.dashboardConfig = loadDashboardConfig()
        refreshCachedProgress()
        isOnline = apiClient != nil
        guard !isGuest else { return }
        updateSyncState()
        Task {
            await refreshDashboardConfig()
        }
        Task {
            await refreshDashboardSummary()
        }
    }
    
    // MARK: - Public API
    
    /// Get stats for a specific challenge
    public func stats(for challengeId: String) -> ChallengeStats? {
        stats[challengeId]
    }
    
    /// Refresh challenges from server (called on app launch, pull-to-refresh)
    public func refresh() async {
        guard let apiClient else {
            refreshCachedProgress()
            return
        }
        print("[ChallengesManager] refresh() called, current challenges: \(challenges.count)")
        // Only show loading spinner if we have no cached data
        // Otherwise just refresh silently in background
        if challenges.isEmpty {
            isLoading = true
        } else {
            isRefreshing = true
        }
        errorMessage = nil
        
        do {
            let refreshVersion = entryMutationVersion
            async let serverChallenges = apiClient.listChallenges(includeArchived: true)
            async let serverSummary = apiClient.getDashboardSummary()
            let serverData = try await serverChallenges
            mergeChallenges(serverData, preserveEntryStats: entryMutationVersion != refreshVersion)
            challenges = localStore.loadChallenges()
            stats = localStore.loadStats()
            let summary = try await serverSummary
            serverDashboardStats = summary.dashboard
            serverPersonalRecords = summary.records
            isOnline = true
            print("[ChallengesManager] refresh() success, challenges: \(challenges.count)")
            Task {
                await refreshEntriesForDashboard()
                await refreshDashboardConfig()
            }
            
            // Try to sync any pending changes
            await syncPendingChanges()
        } catch let error as APIError {
            print("[ChallengesManager] refresh() APIError: \(error.localizedDescription)")
            if error.isRecoverable || error.requiresReauth {
                isOnline = false
                syncState = .offline
            } else {
                errorMessage = error.errorDescription
            }
            // Reload from local storage on error
            challenges = localStore.loadChallenges()
            stats = localStore.loadStats()
            refreshCachedProgress()
            serverDashboardStats = nil
            serverPersonalRecords = nil
            print("[ChallengesManager] refresh() loaded from local: \(challenges.count) challenges")
            Task {
                await refreshDashboardSummary()
                await refreshDashboardConfig()
            }
        } catch {
            print("[ChallengesManager] refresh() error: \(error.localizedDescription)")
            isOnline = false
            syncState = .offline
            // Reload from local storage on error
            challenges = localStore.loadChallenges()
            stats = localStore.loadStats()
            refreshCachedProgress()
            serverDashboardStats = nil
            serverPersonalRecords = nil
            print("[ChallengesManager] refresh() loaded from local: \(challenges.count) challenges")
            Task {
                await refreshDashboardSummary()
                await refreshDashboardConfig()
            }
        }
        
        isLoading = false
        isRefreshing = false
        updateSyncState()
    }

    private func mergeChallenges(_ serverData: [ChallengeWithStats], preserveEntryStats: Bool) {
        let pendingIDs = Set(localEntryStore.loadPendingChanges().compactMap { change -> Challenge.ID? in
            switch change {
            case .create(_, let request): request.challengeId
            case .update(let id, _): localEntryStore.getEntry(id: id)?.challengeId
            case .delete: nil
            }
        })
        let optimisticStats = stats
        localStore.mergeWithServer(serverData)
        for (id, progress) in optimisticStats where preserveEntryStats || pendingIDs.contains(id) {
            if localStore.getChallenge(id: id) != nil {
                localStore.upsertStats(progress, for: id)
            }
        }
    }

    /// Refresh dashboard stats + personal records summary
    public func refreshDashboardSummary() async {
        guard let apiClient else { return }
        do {
            let summary = try await apiClient.getDashboardSummary()
            serverDashboardStats = summary.dashboard
            serverPersonalRecords = summary.records
        } catch {
            serverDashboardStats = nil
            serverPersonalRecords = nil
        }
    }
    
    /// Create a new challenge (optimistic, queues for sync)
    public func createChallenge(
        name: String,
        target: Int,
        timeframeType: TimeframeType,
        startDate: Date,
        endDate: Date,
        color: String = "#4B5563",
        icon: String = "checkmark",
        isPublic: Bool = false,
        countType: CountType = .simple,
        unitLabel: String? = nil,
        defaultIncrement: Int? = nil
    ) async {
        let tempId = UUID().uuidString
        let now = ISO8601DateFormatter().string(from: Date())
        let dateFormatter = Self.fullDateFormatter
        
        // Create local challenge immediately (optimistic)
        let challenge = Challenge(
            id: tempId,
            userId: "",  // Will be set by server
            name: name,
            target: target,
            timeframeType: timeframeType,
            startDate: dateFormatter.string(from: startDate),
            endDate: dateFormatter.string(from: endDate),
            color: color,
            icon: icon,
            isPublic: isPublic,
            isArchived: false,
            countType: countType,
            unitLabel: unitLabel,
            defaultIncrement: defaultIncrement,
            createdAt: now,
            updatedAt: now
        )
        
        // Create initial stats for new challenge
        let initialStats = ChallengeProgress.updating(challenge: challenge, total: 0)

        localStore.upsertChallenge(challenge)
        localStore.upsertStats(initialStats, for: tempId)
        if !isGuest {
            localStore.addPendingChange(.create(id: tempId))
            Analytics.capture(.challengeCreated)
        }
        challenges = localStore.loadChallenges()
        stats = localStore.loadStats()
        print("[ChallengesManager] Created challenge '\(name)' with id \(tempId), total challenges: \(challenges.count)")
        updateSyncState()
        
        // Try to sync immediately if online
        if isOnline {
            await syncPendingChanges()
        }
    }
    
    /// Update an existing challenge (optimistic)
    public func updateChallenge(
        id: String,
        name: String? = nil,
        target: Int? = nil,
        color: String? = nil,
        icon: String? = nil,
        isPublic: Bool? = nil,
        isArchived: Bool? = nil
    ) async {
        guard let challenge = localStore.getChallenge(id: id) else { return }
        
        // Create updated challenge
        let updated = Challenge(
            id: challenge.id,
            userId: challenge.userId,
            name: name ?? challenge.name,
            target: target ?? challenge.target,
            timeframeType: challenge.timeframeType,
            startDate: challenge.startDate,
            endDate: challenge.endDate,
            color: color ?? challenge.color,
            icon: icon ?? challenge.icon,
            isPublic: isPublic ?? challenge.isPublic,
            isArchived: isArchived ?? challenge.isArchived,
            countType: challenge.countType,
            unitLabel: challenge.unitLabel,
            defaultIncrement: challenge.defaultIncrement,
            createdAt: challenge.createdAt,
            updatedAt: ISO8601DateFormatter().string(from: Date())
        )
        
        localStore.upsertChallenge(updated)
        if !isGuest {
            localStore.addPendingChange(.update(id: id))
            Analytics.capture(isArchived == true ? .challengeArchived : .challengeUpdated)
        }
        challenges = localStore.loadChallenges()
        updateStatsOptimistically(for: id, addedCount: 0)
        updateSyncState()
        
        if isOnline {
            await syncPendingChanges()
        }
    }
    
    /// Archive a challenge
    public func archiveChallenge(id: String) async {
        await updateChallenge(id: id, isArchived: true)
    }
    
    /// Unarchive a challenge
    public func unarchiveChallenge(id: String) async {
        await updateChallenge(id: id, isArchived: false)
    }
    
    /// Delete a challenge (optimistic)
    public func deleteChallenge(id: String) async {
        localStore.removeChallenge(id: id)
        if isGuest {
            deletedGuestEntries = localEntryStore.loadEntries(forChallenge: id)
            localEntryStore.saveEntries(allEntries.filter { $0.challengeId != id })
            markEntriesUpdated()
        } else {
            localStore.addPendingChange(.delete(id: id))
        }
        challenges = localStore.loadChallenges()
        stats = localStore.loadStats()
        updateSyncState()
        
        if isOnline {
            await syncPendingChanges()
        }
    }
    
    public func restoreChallenge(_ challenge: Challenge) async {
        if let apiClient {
            _ = try? await apiClient.restoreChallenge(id: challenge.id)
            await refresh()
        } else {
            localStore.upsertChallenge(challenge)
            let entries = deletedGuestEntries.filter { $0.challengeId == challenge.id }
            localEntryStore.saveEntries(allEntries + entries)
            deletedGuestEntries = []
            reloadGuestData()
        }
    }

    public func restoreEntry(_ entry: Entry) async {
        if let apiClient {
            _ = try? await apiClient.restoreEntry(id: entry.id)
            await refresh()
            await fetchEntries(for: entry.challengeId)
        } else {
            localEntryStore.upsertEntry(entry)
            reloadGuestData()
        }
    }

    public func importGuestData(_ data: ImportDataRequest) {
        guard isGuest else { return }
        for challenge in data.challenges { localStore.upsertChallenge(challenge) }
        for entry in data.entries { localEntryStore.upsertEntry(entry) }
        reloadGuestData()
    }

    private func reloadGuestData() {
        challenges = localStore.loadChallenges()
        let grouped = Dictionary(grouping: localEntryStore.loadEntries(), by: \.challengeId)
        stats = Dictionary(uniqueKeysWithValues: challenges.map { challenge in
            let entries = grouped[challenge.id] ?? []
            return (challenge.id, ChallengeProgress.updating(challenge: challenge,
                total: entries.reduce(0) { $0 + $1.count }, entries: entries))
        })
        localStore.saveStats(stats)
        markEntriesUpdated()
    }

    /// Get challenge by ID
    public func challenge(id: String) -> Challenge? {
        challenges.first { $0.id == id }
    }
    
    /// Active (non-archived) challenges
    public var activeChallenges: [Challenge] {
        challenges.filter { !$0.isArchived }
    }
    
    /// Archived challenges
    public var archivedChallenges: [Challenge] {
        challenges.filter { $0.isArchived }
    }
    
    // MARK: - Entry Management (Optimistic)
    
    /// Record one count using the same offline queue as a full entry.
    public func incrementChallenge(id: String) {
        guard let challenge = challenge(id: id), challenge.hasStarted,
              !challenge.isArchived, challenge.resolvedCountType == .simple else { return }
        addEntry(CreateEntryRequest(
            challengeId: id,
            date: Self.fullDateFormatter.string(from: .now),
            count: 1
        ))
        TallyHaptics.shared.hapticForCount(1)
    }

    /// Add an entry optimistically - saves locally first, syncs in background
    /// Returns immediately after local save for instant UI feedback
    public func addEntry(_ request: CreateEntryRequest) {
        let tempId = UUID().uuidString
        let now = ISO8601DateFormatter().string(from: Date())
        
        // Create local entry immediately (optimistic)
        let entry = Entry(
            id: tempId,
            userId: "",  // Will be set by server
            challengeId: request.challengeId,
            date: request.date,
            count: request.count,
            sets: request.sets,
            note: request.note,
            feeling: request.feeling,
            createdAt: now,
            updatedAt: now
        )
        
        // Save locally and queue for sync
        entryMutationVersion += 1
        localEntryStore.upsertEntry(entry)
        if !isGuest {
            localEntryStore.addPendingChange(.create(id: tempId, request: request))
            Analytics.capture(.entryCreated)
        }
        
        // Update stats optimistically
        updateStatsOptimistically(for: request.challengeId, addedCount: request.count)
        markEntriesUpdated()
        
        updateSyncState()
        
        // Try to sync immediately in background if online
        if isOnline {
            Task {
                await syncPendingEntries()
            }
        }
    }
    
    /// Update stats locally after adding entry (optimistic update)
    private func updateStatsOptimistically(for challengeId: String, addedCount: Int) {
        guard let challenge = challenges.first(where: { $0.id == challengeId }) else { return }
        let currentStats = stats[challengeId]
        let newTotal = max(0, (currentStats?.totalCount ?? 0) + addedCount)
        let cachedEntries = localEntryStore.loadEntries(forChallenge: challengeId)
        let updatedStats = ChallengeProgress.updating(
            challenge: challenge,
            total: newTotal,
            previous: currentStats,
            entries: cachedEntries
        )

        // Update in-memory and persisted stats
        var updatedStatsMap = stats
        updatedStatsMap[challengeId] = updatedStats
        stats = updatedStatsMap
        localStore.upsertStats(updatedStats, for: challengeId)
    }
    
    /// Cached dates advance even when the account is offline or no entry is added.
    private func refreshCachedProgress() {
        var refreshed = stats
        for challenge in challenges {
            guard let previous = stats[challenge.id] else { continue }
            let current = ChallengeProgress.updating(challenge: challenge, total: previous.totalCount, previous: previous, entries: localEntryStore.loadEntries(forChallenge: challenge.id))
            if current != previous {
                refreshed[challenge.id] = current
                localStore.upsertStats(current, for: challenge.id)
            }
        }
        stats = refreshed
    }

    /// Get recent entries for a challenge (from local cache)
    public func recentEntries(for challengeId: String, limit: Int = 10) -> [Entry] {
        localEntryStore.loadEntries(forChallenge: challengeId)
            .sorted { $0.date > $1.date }
            .prefix(limit)
            .map { $0 }
    }
    
    /// Fetch and cache entries for a challenge from server
    public func fetchEntries(for challengeId: String) async {
        guard let apiClient else { return }
        while !Task.isCancelled {
            if isSyncingEntries {
                deferredEntryFetches.insert(challengeId)
                return
            }

            let fetchVersion = entryMutationVersion
            do {
                let serverEntries = try await apiClient.listEntries(challengeId: challengeId)
                guard !isSyncingEntries, entryMutationVersion == fetchVersion else { continue }
                localEntryStore.mergeWithServer(serverEntries, forChallenge: challengeId)
                markEntriesUpdated()
            } catch {
                // Local cache remains available after a failed fetch.
            }
            return
        }
    }

    /// Update a cached entry and queue for sync
    public func updateEntry(_ entry: Entry, request: UpdateEntryRequest) {
        if let sets = request.sets, !sets.isEmpty {
            let sum = sets.reduce(0, +)
            if request.count != nil && request.count != sum {
                print("[ChallengesManager] updateEntry count mismatch for sets; updating to \(sum)")
            }
        }
        let effectiveCount = request.sets.map { $0.reduce(0, +) } ?? request.count ?? entry.count
        let updated = Entry(
            id: entry.id,
            userId: entry.userId,
            challengeId: entry.challengeId,
            date: request.date ?? entry.date,
            count: effectiveCount,
            sets: request.sets ?? entry.sets,
            note: request.note ?? entry.note,
            feeling: request.feeling ?? entry.feeling,
            createdAt: entry.createdAt,
            updatedAt: Self.timestampFormatter.string(from: Date())
        )
        
        let syncRequest = UpdateEntryRequest(
            date: request.date,
            count: effectiveCount,
            sets: request.sets,
            note: request.note,
            feeling: request.feeling
        )
        entryMutationVersion += 1
        localEntryStore.upsertEntry(updated)
        if !isGuest {
            localEntryStore.addPendingChange(.update(id: entry.id, request: syncRequest))
            Analytics.capture(.entryUpdated)
        }
        updateStatsForEntryUpdate(entry, updated)
        markEntriesUpdated()
        updateSyncState()
        
        if isOnline {
            Task {
                await syncPendingEntries()
            }
        }
    }
    
    /// Delete a cached entry and queue for sync
    public func deleteEntry(_ entry: Entry) {
        entryMutationVersion += 1
        localEntryStore.removeEntry(id: entry.id)
        if !isGuest {
            localEntryStore.addPendingChange(.delete(id: entry.id))
            Analytics.capture(.entryDeleted)
        }
        updateStatsForEntryDelete(entry)
        markEntriesUpdated()
        updateSyncState()
        
        if isOnline {
            Task {
                await syncPendingEntries()
            }
        }
    }
    
    // MARK: - Private Helpers
    
    /// Sync all pending changes to server
    private func syncPendingChanges() async {
        guard let apiClient else { return }
        let pendingChanges = localStore.loadPendingChanges()
        guard !pendingChanges.isEmpty else {
            syncState = .synced
            return
        }
        
        syncState = .syncing
        
        for change in pendingChanges {
            do {
                switch change {
                case .create(let id):
                    if let local = localStore.getChallenge(id: id) {
                        let request = CreateChallengeRequest(
                            name: local.name,
                            target: local.target,
                            timeframeType: local.timeframeType,
                            startDate: local.startDate,
                            endDate: local.endDate,
                            color: local.color,
                            icon: local.icon,
                            isPublic: local.isPublic,
                            countType: local.countType,
                            unitLabel: local.unitLabel,
                            defaultIncrement: local.defaultIncrement
                        )
                        let serverChallenge = try await apiClient.createChallenge(request)
                        
                        // Replace temp ID with server ID
                        localStore.removeChallenge(id: id)
                        localStore.upsertChallenge(serverChallenge)
                        localStore.removePendingChange(for: id)
                    }
                    
                case .update(let id):
                    if let local = localStore.getChallenge(id: id) {
                        let request = UpdateChallengeRequest(
                            name: local.name,
                            target: local.target,
                            color: local.color,
                            icon: local.icon,
                            isPublic: local.isPublic,
                            isArchived: local.isArchived,
                            countType: local.countType,
                            unitLabel: local.unitLabel,
                            defaultIncrement: local.defaultIncrement
                        )
                        let serverChallenge = try await apiClient.updateChallenge(id: id, data: request)
                        localStore.upsertChallenge(serverChallenge)
                        localStore.removePendingChange(for: id)
                    }
                    
                case .delete(let id):
                    try await apiClient.deleteChallenge(id: id)
                    localStore.removePendingChange(for: id)
                    
                case .archive(let id):
                    let serverChallenge = try await apiClient.archiveChallenge(id: id)
                    localStore.upsertChallenge(serverChallenge)
                    localStore.removePendingChange(for: id)
                }
                
            } catch let error as APIError {
                if !error.isRecoverable && !error.requiresReauth {
                    // Remove failed non-recoverable changes
                    localStore.removePendingChange(for: change.challengeId)
                }
                // Keep recoverable errors in queue for retry
            } catch {
                // Network errors - keep in queue for retry
            }
        }
        
        challenges = localStore.loadChallenges()
        stats = localStore.loadStats()
        updateSyncState()
    }
    
    /// Sync all pending entry changes to server
    private func syncPendingEntries() async {
        guard isOnline else { return }
        if isSyncingEntries {
            needsEntrySync = true
            return
        }

        isSyncingEntries = true
        repeat {
            needsEntrySync = false
            await sendPendingEntries()
        } while isOnline && needsEntrySync
        isSyncingEntries = false
        updateSyncState()

        let deferredFetches = deferredEntryFetches
        deferredEntryFetches.removeAll()
        for challengeId in deferredFetches {
            await fetchEntries(for: challengeId)
        }
    }

    private func sendPendingEntries() async {
        guard let apiClient else { return }
        let pendingChanges = localEntryStore.loadPendingChanges()
        guard !pendingChanges.isEmpty else {
            updateSyncState()
            return
        }
        
        syncState = .syncing
        
        for change in pendingChanges {
            do {
                switch change {
                case .create(let tempId, let request):
                    // Create on server
                    let serverEntry = try await apiClient.createEntry(request)
                    
                    // Replace temp entry with server entry
                    localEntryStore.removeEntry(id: tempId)
                    localEntryStore.upsertEntry(serverEntry)
                    localEntryStore.removePendingChange(for: tempId)
                    
                case .update(let id, let request):
                    let serverEntry = try await apiClient.updateEntry(id: id, data: request)
                    localEntryStore.upsertEntry(serverEntry)
                    localEntryStore.removePendingChange(for: id)
                    
                case .delete(let id):
                    try await apiClient.deleteEntry(id: id)
                    localEntryStore.removePendingChange(for: id)
                }
                
            } catch let error as APIError {
                if !error.isRecoverable && !error.requiresReauth {
                    // Remove failed non-recoverable changes
                    localEntryStore.removePendingChange(for: change.entryId)
                }
                // Keep recoverable errors in queue for retry
            } catch {
                // Network errors - keep in queue for retry
            }
        }
        
        // After syncing entries, refresh to get updated stats from server
        // This ensures stats are accurate after server-side recalculation
        entryMutationVersion += 1
        markEntriesUpdated()

        // New local entries may arrive while either request is suspended.
        guard isOnline, localEntryStore.loadPendingChanges().isEmpty else { return }
        let syncedVersion = entryMutationVersion
        do {
            let serverData = try await apiClient.listChallenges(includeArchived: true)
            guard entryMutationVersion == syncedVersion else { return }
            localStore.mergeWithServer(serverData)
            stats = localStore.loadStats()
        } catch {
            // Failed to refresh stats, keep optimistic values.
        }
    }

    /// Load cached dashboard config (local-first)
    private func loadDashboardConfig() -> DashboardConfig {
        guard let data = dashboardConfigDefaults.data(forKey: dashboardConfigKey),
              let config = try? JSONDecoder().decode(DashboardConfig.self, from: data) else {
            return .default
        }
        return config
    }
    
    /// Persist dashboard config to local cache
    private func saveDashboardConfig(_ config: DashboardConfig) {
        guard let data = try? JSONEncoder().encode(config) else { return }
        dashboardConfigDefaults.set(data, forKey: dashboardConfigKey)
    }
    
    /// Update config locally and sync to API in background
    public func updateDashboardConfig(_ config: DashboardConfig) {
        dashboardConfig = config
        saveDashboardConfig(config)
        guard !isGuest else { return }
        Task {
            await syncDashboardConfig(config)
        }
    }
    
    /// Fetch config from API and merge with local defaults
    public func refreshDashboardConfig() async {
        guard let apiClient else { return }
        do {
            let server = try await apiClient.getUserPreferences()
            dashboardConfig = server.dashboardConfig
            saveDashboardConfig(server.dashboardConfig)
        } catch {
            // Local cache remains
        }
    }
    
    /// Sync updated config to API (best-effort)
    private func syncDashboardConfig(_ config: DashboardConfig) async {
        guard let apiClient else { return }
        do {
            _ = try await apiClient.updateUserPreferences(dashboardConfig: config)
        } catch {
            // Best-effort; local cache is source of truth until next sync
        }
    }
    
    private func updateStatsForEntryUpdate(_ oldEntry: Entry, _ newEntry: Entry) {
        guard oldEntry.challengeId == newEntry.challengeId else {
            updateStatsForEntryDelete(oldEntry)
            updateStatsOptimistically(for: newEntry.challengeId, addedCount: newEntry.count)
            return
        }
        let delta = newEntry.count - oldEntry.count
        guard delta != 0 else { return }
        updateStatsOptimistically(for: newEntry.challengeId, addedCount: delta)
    }
    
    private func updateStatsForEntryDelete(_ entry: Entry) {
        updateStatsOptimistically(for: entry.challengeId, addedCount: -entry.count)
    }
    
    /// Update sync state based on pending changes
    private func updateSyncState() {
        guard !isGuest else { return }
        let challengePendingCount = localStore.loadPendingChanges().count
        let entryPendingCount = localEntryStore.loadPendingChanges().count
        let totalPending = challengePendingCount + entryPendingCount
        
        if !isOnline {
            syncState = .offline
        } else if totalPending > 0 {
            syncState = .pending(count: totalPending)
        } else {
            syncState = .synced
        }
        
        // Notify widget data update callback if set
        widgetDataUpdateCallback?(challenges, stats)
    }
    
    /// Callback for widget data updates - set by main app to sync data to widgets
    public var widgetDataUpdateCallback: (([Challenge], [String: ChallengeStats]) -> Void)?
    
    /// Clear all local data (for logout)
    public func clearLocalData() {
        deletedGuestEntries = []
        localStore.clearAll()
        localEntryStore.clearAll()
        challenges = []
        stats = [:]
        markEntriesUpdated()
        syncState = .synced
    }

    private func markEntriesUpdated() {
        entriesVersion += 1
    }

    private func refreshEntriesForDashboard() async {
        let challengeIds = activeChallenges.map { $0.id }
        await withTaskGroup(of: Void.self) { group in
            for id in challengeIds {
                group.addTask {
                    await self.fetchEntries(for: id)
                }
            }
        }
    }
}
