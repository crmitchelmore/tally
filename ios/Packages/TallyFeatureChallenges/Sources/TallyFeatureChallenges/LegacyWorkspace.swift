import Foundation
import TallyCore

/// Older builds used the same keys for account and offline tracking. Decide
/// ownership once, before the user can choose a different mode or sign in.
public enum LegacyWorkspace {
    public static func preserve(defaults: UserDefaults = .standard, cachedAccountID: String?) {
        let marker = "tally.didScopeLocalStores"
        guard !defaults.bool(forKey: marker) else { return }
        let suffixes = ["challenges.data", "challenges.stats", "entries.data", "dashboard.config"]
        let challenges = LocalChallengeStore(defaults: defaults).loadChallenges()
        let entries = LocalEntryStore(defaults: defaults).loadEntries()
        let owners = Set(challenges.map(\.userId) + entries.map(\.userId)).subtracting([""])
        if defaults.bool(forKey: "tally.offlineMode") {
            // Never expose an account's cached records in guest mode. Keep the
            // original bytes untouched when a legacy cache has ambiguous owners.
            if cachedAccountID == nil, owners.isEmpty {
                copy(suffixes, to: .guest, defaults: defaults)
            }
        } else if let cachedAccountID, owners.isSubset(of: [cachedAccountID]) {
            copy(suffixes + ["challenges.pending", "entries.pending"],
                 to: .account(cachedAccountID), defaults: defaults)
        }
        defaults.set(true, forKey: marker)
    }

    private static func copy(_ suffixes: [String], to workspace: TallyWorkspace, defaults: UserDefaults) {
        for suffix in suffixes {
            if let data = defaults.data(forKey: "tally." + suffix) {
                defaults.set(data, forKey: workspace.keyPrefix + "." + suffix)
            }
        }
    }
}
