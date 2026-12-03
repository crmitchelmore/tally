import XCTest

final class DesignRefreshTests: TallyUITestCase {
    func testReadingIdeaCanBeEditedLoggedAndRestored() {
        let dashboard = DashboardPage(app: app)
        waitAndTap(dashboard.createChallengeButton)
        waitAndTap(app.buttons["reading-idea"])
        XCTAssertEqual(app.textFields["challenge-name-input"].value as? String, "Read a little every day")
        XCTAssertEqual(app.textFields["challenge-target-input"].value as? String, "500")
        waitAndTap(app.buttons["save-challenge-button"])

        let log = dashboard.quickAddButton(forChallenge: "Read a little every day")
        waitAndTap(log)
        let entry = EntryDialogPage(app: app)
        entry.setCountWithIncrementButtons(25)
        entry.save()

        let progress = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "25 of 500")).firstMatch
        XCTAssertTrue(progress.waitForExistence(timeout: 10), "The dashboard should display the saved entry.")
        app.terminate()
        app.launchArguments = ["--offline-mode"]
        app.launch()
        XCTAssertTrue(progress.waitForExistence(timeout: 10), "Progress must survive relaunch.")
    }
}

extension DesignRefreshTests {
    func testTallyAndDraftSurviveRotationAndRelaunch() {
        defer { XCUIDevice.shared.orientation = .portrait }
        let name = "Read a little every day"
        let dashboard = DashboardPage(app: app)
        waitAndTap(dashboard.createChallengeButton)
        waitAndTap(app.buttons["reading-idea"])
        waitAndTap(app.buttons["save-challenge-button"])

        let increment = app.buttons["increment-\(name)"]
        XCTAssertTrue(increment.waitForExistence(timeout: 5))
        for _ in 0..<3 {
            increment.tap()
        }
        let row = app.buttons["open-challenge-\(name)"]
        assertLabel(row, contains: "3 of 500")
        let actions = dashboard.challengeCard(named: name).buttons.allElementsBoundByIndex.map(\.identifier)
        XCTAssertEqual(actions, ["open-challenge-\(name)", "increment-\(name)", "quick-add"])
        XCTAssertGreaterThanOrEqual(increment.frame.height, 44)
        captureLayout("challenge-list-portrait")

        waitAndTap(row)
        let total = app.staticTexts["challenge-total-count"]
        assertLabel(total, equals: "3")
        XCUIDevice.shared.orientation = .landscapeLeft
        assertLabel(total, equals: "3")
        captureLayout("challenge-detail-landscape")

        waitAndTap(app.buttons["detail-add-entry"])
        let entry = EntryDialogPage(app: app)
        entry.setCountWithIncrementButtons(25)
        let count = entry.countInput
        count.tap()
        count.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        XCUIDevice.shared.orientation = .portrait
        XCTAssertTrue(count.waitForExistence(timeout: 5))
        XCTAssertEqual(count.value as? String, "25")
        count.typeText(XCUIKeyboardKey.delete.rawValue + "6")
        XCTAssertEqual(count.value as? String, "26", "The count field should keep focus during resize.")
        captureLayout("draft-after-rotation")
        waitAndTap(app.buttons["addEntryNavButton"])
        assertLabel(total, equals: "29")

        let history = app.staticTexts["Entry History"]
        for _ in 0..<7 where !history.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(history.isHittable)
        XCUIDevice.shared.orientation = .landscapeRight
        XCTAssertTrue(app.buttons["detail-add-entry"].isHittable)
        XCTAssertTrue(history.exists)
        XCUIDevice.shared.orientation = .portrait

        let edit = app.buttons.matching(identifier: "Edit entry").firstMatch
        for _ in 0..<4 where !edit.isHittable {
            app.swipeUp()
        }
        waitAndTap(edit)
        let editCount = app.textFields["countInput"].firstMatch
        entry.setCountWithIncrementButtons(42)
        XCUIDevice.shared.orientation = .landscapeLeft
        XCTAssertEqual(editCount.value as? String, "42")
        waitAndTap(app.navigationBars["Edit Entry"].buttons["Cancel"])
        XCUIDevice.shared.orientation = .portrait

        app.terminate()
        app.launchArguments = ["--uitesting", "--offline-mode"]
        app.launch()
        assertLabel(row, contains: "29 of 500")
    }

    func testSettingsSurvivesRotationWithoutTipping() {
        defer { XCUIDevice.shared.orientation = .portrait }
        waitAndTap(app.buttons["Profile"].firstMatch)
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
        XCUIDevice.shared.orientation = .landscapeLeft
        XCTAssertTrue(app.navigationBars["Settings"].exists)
        XCTAssertFalse(app.staticTexts["Support Development"].exists)
        waitAndTap(app.navigationBars["Settings"].buttons["Done"])
        XCTAssertTrue(app.buttons["Profile"].firstMatch.isHittable)
    }

    func testSelectionStatesInChallengeAndEntryControls() {
        let name = "Read a little every day"
        let dashboard = DashboardPage(app: app)
        waitAndTap(dashboard.createChallengeButton)
        waitAndTap(app.buttons["reading-idea"])

        let blue = app.buttons["Color #2563EB"]
        let yellow = app.buttons["Color #CA8A04"]
        reveal(yellow)
        XCTAssertTrue(blue.isSelected)
        XCTAssertFalse(yellow.isSelected)
        yellow.tap()
        XCTAssertTrue(yellow.isSelected)
        XCTAssertFalse(blue.isSelected)
        captureLayout("selection-color")

        let book = app.buttons["book.fill"]
        let star = app.buttons["star.fill"]
        reveal(star)
        XCTAssertTrue(book.isSelected)
        star.tap()
        XCTAssertTrue(star.isSelected)
        XCTAssertFalse(book.isSelected)
        captureLayout("selection-icon")
        tapSheetToolbarButton(app.buttons["save-challenge-button"])

        waitAndTap(dashboard.createChallengeButton)
        waitAndTap(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Movement")).firstMatch)
        tapSheetToolbarButton(app.buttons["save-challenge-button"])

        let reading = app.buttons["open-challenge-Read a little every day"]
        let movement = app.buttons["open-challenge-Make time to move"]
        XCTAssertTrue(reading.waitForExistence(timeout: 8))
        XCTAssertFalse(reading.isSelected)
        XCTAssertFalse(movement.isSelected)
        captureLayout("selection-challenges")

        waitAndTap(dashboard.quickAddButton(forChallenge: name))
        waitAndTap(app.buttons["More options"])
        let good = app.buttons["feelingGood"]
        reveal(good)
        XCTAssertFalse(good.isSelected)
        good.tap()
        XCTAssertTrue(good.isSelected)
        captureLayout("selection-add-entry-feeling")
        tapSheetToolbarButton(app.buttons["addEntryNavButton"])

        waitAndTap(reading)
        XCTAssertTrue(app.staticTexts["challenge-total-count"].waitForExistence(timeout: 8))
        if reading.isHittable {
            XCTAssertTrue(reading.isSelected)
            XCTAssertFalse(movement.isSelected)
            captureLayout("selection-sidebar-detail")
        }

        let date = app.buttons["Date"]
        let count = app.buttons["Count"]
        reveal(count)
        XCTAssertTrue(date.isSelected)
        XCTAssertFalse(count.isSelected)
        count.tap()
        XCTAssertTrue(count.isSelected)
        XCTAssertFalse(date.isSelected)
        captureLayout("selection-history-sort")

        let edit = app.buttons.matching(identifier: "Edit entry").firstMatch
        reveal(edit)
        edit.tap()
        reveal(good)
        XCTAssertTrue(good.isSelected)
        let tough = app.buttons["feelingTough"]
        tough.tap()
        XCTAssertTrue(tough.isSelected)
        XCTAssertFalse(good.isSelected)
        captureLayout("selection-edit-entry-feeling")
        tapSheetToolbarButton(app.navigationBars["Edit Entry"].buttons["Cancel"])
    }

    private func tapSheetToolbarButton(_ button: XCUIElement) {
        // On Duo, the system can collapse a sheet's navigation bar while its content scrolls.
        for _ in 0..<7 where !button.isHittable {
            app.swipeDown()
        }
        XCTAssertTrue(button.isHittable, "Could not reveal sheet toolbar button \(button)")
        button.tap()
    }

    private func reveal(_ element: XCUIElement) {
        for _ in 0..<7 where !element.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(element.isHittable, "Could not reveal \(element)")
    }

    private func assertLabel(_ element: XCUIElement, contains value: String) {
        waitForLabel(element, matching: NSPredicate(format: "label CONTAINS %@", value))
    }

    private func assertLabel(_ element: XCUIElement, equals value: String) {
        waitForLabel(element, matching: NSPredicate(format: "label == %@", value))
    }

    private func waitForLabel(_ element: XCUIElement, matching predicate: NSPredicate) {
        XCTAssertTrue(element.waitForExistence(timeout: 8))
        let label = XCTNSPredicateExpectation(predicate: predicate, object: element)
        XCTAssertEqual(XCTWaiter.wait(for: [label], timeout: 5), .completed,
                       "Expected \(predicate.predicateFormat). Actual label: \(element.label)")
    }

    private func captureLayout(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
