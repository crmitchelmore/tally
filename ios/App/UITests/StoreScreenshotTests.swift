import XCTest

/// Reproducible store assets, captured from the actual app with fictional local goals.
final class StoreScreenshotTests: TallyUITestCase {
    func testCaptureStoreScreens() {
        let dashboard = DashboardPage(app: app)
        waitAndTap(dashboard.createChallengeButton)
        waitAndTap(app.buttons["reading-idea"])
        waitAndTap(app.buttons["save-challenge-button"])
        waitAndTap(dashboard.quickAddButton(forChallenge: "Read a little every day"))
        let entry = EntryDialogPage(app: app)
        enter25AfterClearingInitialCount(in: entry.countInput)
        entry.save()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "25 of 500 pages")).firstMatch.waitForExistence(timeout: 10))
        capture("01-progress")
        dashboard.tapChallenge(named: "Read a little every day")
        let detail = ChallengeDetailPage(app: app)
        detail.assertTitle(contains: "Read a little every day")
        let total = app.staticTexts["challenge-total-count"]
        let correctTotal = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", "25"), object: total)
        XCTAssertEqual(XCTWaiter.wait(for: [correctTotal], timeout: 5), .completed)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Best day: 25 pages")).firstMatch.waitForExistence(timeout: 5))
        capture("02-goal")
        waitAndTap(detail.addEntryButton)
        entry.assertIsVisible()
        capture("03-add-entry")
    }
    private func capture(_ name: String) {
        // Accessibility can settle before the presentation/tally animation.
        Thread.sleep(forTimeInterval: 1)
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
