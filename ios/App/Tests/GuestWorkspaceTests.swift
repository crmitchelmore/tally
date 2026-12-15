import XCTest
import TallyCore
import TallyFeatureChallenges

@MainActor
final class GuestWorkspaceTests: XCTestCase {
    func testGuestWritesSurviveRelaunchAndStayOutOfAccountCachesAndQueues() async throws {
        let suite = "guest-regression.\(UUID())"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let accountA = TallyWorkspace.account("user_a")
        let accountB = TallyWorkspace.account("user_b")
        let accountStore = LocalChallengeStore(defaults: defaults, keyPrefix: accountA.keyPrefix)
        accountStore.addPendingChange(.delete(id: "account-only"))

        let guest = ChallengesManager(workspace: .guest, defaults: defaults)
        XCTAssertNil(guest.apiClient)
        await guest.createChallenge(name: "Pages", target: 20, timeframeType: .year,
                                    startDate: .now, endDate: .now)
        let id = try XCTUnwrap(guest.challenges.first?.id)
        await guest.updateChallenge(id: id, name: "Reading")
        guest.incrementChallenge(id: id)
        let entry = try XCTUnwrap(guest.entries(for: id).first)
        guest.updateEntry(entry, request: .init(count: 4, note: "Guest note"))
        await guest.fetchEntries(for: id)
        await guest.refresh()
        let reopened = ChallengesManager(workspace: .guest, defaults: defaults)
        XCTAssertEqual(reopened.challenge(id: id)?.name, "Reading")
        XCTAssertEqual(reopened.stats(for: id)?.totalCount, 4)
        XCTAssertEqual(reopened.entries(for: id).first?.note, "Guest note")
        let guestKeys = TallyWorkspace.guest.keyPrefix
        XCTAssertNil(defaults.data(forKey: guestKeys + ".challenges.pending"))
        XCTAssertNil(defaults.data(forKey: guestKeys + ".entries.pending"))

        for account in [accountA, accountB] {
            let manager = ChallengesManager(workspace: account, defaults: defaults)
            XCTAssertNotNil(manager.apiClient)
            XCTAssertTrue(manager.challenges.isEmpty)
            XCTAssertTrue(manager.allEntries.isEmpty)
        }
        reopened.clearLocalData()
        XCTAssertEqual(accountStore.loadPendingChanges(), [.delete(id: "account-only")])
    }

    func testExistingAccountCacheAndPendingWorkStayWithOriginalAccount() throws {
        let suite = "guest-upgrade.\(UUID())"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let legacy = LocalChallengeStore(defaults: defaults)
        legacy.addPendingChange(.delete(id: "legacy-id"))
        LegacyWorkspace.preserve(defaults: defaults, cachedAccountID: "user_a")
        LegacyWorkspace.preserve(defaults: defaults, cachedAccountID: "user_b")
        for (workspace, expected) in [(TallyWorkspace.account("user_a"), 1), (.account("user_b"), 0), (.guest, 0)] {
            let store = LocalChallengeStore(defaults: defaults, keyPrefix: workspace.keyPrefix)
            XCTAssertEqual(store.loadPendingChanges().count, expected)
        }
        XCTAssertEqual(legacy.loadPendingChanges().count, 1)
    }
}
