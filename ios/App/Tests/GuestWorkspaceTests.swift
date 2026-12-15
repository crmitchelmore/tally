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
        let accountEntry = Entry(id: "a1", userId: "user_a", challengeId: "private",
                                 date: "2026-01-01", count: 2, note: "Account-only",
                                 createdAt: "2026-01-01", updatedAt: "2026-01-01")
        LocalEntryStore(defaults: defaults, keyPrefix: accountA.keyPrefix).upsertEntry(accountEntry)
        accountStore.addPendingChange(.delete(id: "account-only"))

        let guest = ChallengesManager(workspace: .guest, defaults: defaults)
        XCTAssertNil(guest.apiClient)
        XCTAssertTrue(guest.allEntries.isEmpty)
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
            XCTAssertEqual(manager.allEntries, account == accountA ? [accountEntry] : [])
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

    func testExistingOfflineHistorySurvivesUpgradeWithoutItsOldSyncQueue() throws {
        let suite = "offline-upgrade.\(UUID())"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set(true, forKey: "tally.offlineMode")
        let legacy = LocalEntryStore(defaults: defaults)
        let entry = Entry(id: "local", userId: "", challengeId: "journal", date: "2026-01-01",
                          count: 3, note: "Local history", createdAt: "", updatedAt: "")
        legacy.upsertEntry(entry)
        legacy.addPendingChange(.delete(id: "old-queue"))
        LegacyWorkspace.preserve(defaults: defaults, cachedAccountID: nil)
        let guest = LocalEntryStore(defaults: defaults, keyPrefix: TallyWorkspace.guest.keyPrefix)
        XCTAssertEqual(guest.loadEntries(), [entry])
        XCTAssertTrue(guest.loadPendingChanges().isEmpty)
        LegacyWorkspace.preserve(defaults: defaults, cachedAccountID: "user_a")
        XCTAssertTrue(LocalEntryStore(defaults: defaults, keyPrefix: TallyWorkspace.account("user_a").keyPrefix).loadEntries().isEmpty)
    }

    func testMixedLegacyOwnershipStaysOutOfBothWorkspaces() throws {
        let suite = "mixed-upgrade.\(UUID())"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let legacy = LocalEntryStore(defaults: defaults)
        legacy.upsertEntry(Entry(id: "old", userId: "user_a", challengeId: "private",
                                 date: "2026-01-01", count: 2, createdAt: "", updatedAt: ""))
        LegacyWorkspace.preserve(defaults: defaults, cachedAccountID: "user_b")
        for workspace in [TallyWorkspace.account("user_b"), .guest] {
            XCTAssertTrue(LocalEntryStore(defaults: defaults, keyPrefix: workspace.keyPrefix).loadEntries().isEmpty)
        }
        XCTAssertEqual(legacy.loadEntries().first?.id, "old")
    }

    func testAccountClientUsesOnlyItsOwnSession() async throws {
        // Synthetic tokens and an in-process transport keep real credentials and servers out of the test.
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [AccountResponse.self]
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let client = APIClient(session: session, accountID: "user_a", tokenProvider: { AccountResponse.token })
        let serverEntries = try await client.listEntries()
        XCTAssertEqual(serverEntries.first?.note, "Account history")

        let staleClient = APIClient(session: session, accountID: "user_b", tokenProvider: { AccountResponse.token })
        do {
            _ = try await staleClient.listEntries()
            XCTFail("A workspace must reject another account's session")
        } catch APIError.notAuthenticated {
            // Expected before transport.
        }
    }
}

private final class AccountResponse: URLProtocol, @unchecked Sendable {
    static let token = "test." + Data(#"{"sub":"user_a"}"#.utf8).base64EncodedString() + ".test"
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer " + Self.token)
        XCTAssertEqual(request.url?.path, "/api/v1/entries")
        let payload = #"{"entries":[{"id":"e","userId":"user_a","challengeId":"c","date":"2026-01-01","count":2,"note":"Account history","createdAt":"2026-01-01","updatedAt":"2026-01-01"}]}"#
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(payload.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
