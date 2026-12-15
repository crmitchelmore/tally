import XCTest

final class GuestJourneyTests: XCTestCase {
    func testGuestCanCreateCountEditAndReturnAfterRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        // Run on a freshly created simulator, with the production launch path.
        app.launch()

        let guest = app.buttons["continue-offline-button"]
        XCTAssertTrue(guest.waitForExistence(timeout: 10))
        XCTAssertEqual(guest.label, "Continue without an account")
        capture(app, "First launch workspace choices")
        tap(guest)
        tap(app.buttons["privacy_decline"])
        tap(app.buttons["create-challenge-button"])
        tap(app.buttons["reading-idea"])
        tap(app.buttons["save-challenge-button"])

        let name = "Read a little every day"
        tap(app.buttons["increment-\(name)"])
        let row = app.buttons["open-challenge-\(name)"]
        tap(row)
        let total = app.staticTexts["challenge-total-count"]
        XCTAssertTrue(total.waitForExistence(timeout: 5))
        XCTAssertEqual(total.label, "1")
        let edit = app.buttons.matching(identifier: "Edit entry").firstMatch
        // A partially visible button can report hittable while its center
        // falls inside the home-indicator gesture region.
        let bottom = app.frame.maxY - 64
        for _ in 0..<8 {
            if edit.isHittable && edit.frame.maxY < bottom { break }
            // Scroll the detail pane even when the iPad sidebar is visible.
            let top = app.coordinate(withNormalizedOffset: CGVector(dx: 0.78, dy: 0.32))
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.78, dy: 0.78))
                .press(forDuration: 0.05, thenDragTo: top)
        }
        XCTAssertTrue(edit.isHittable)
        XCTAssertLessThan(edit.frame.maxY, bottom)
        capture(app, "Local entry history")
        tap(edit)
        let increment = app.buttons["incrementButton"].firstMatch
        XCTAssertTrue(increment.waitForExistence(timeout: 5))
        for _ in 0..<6 { increment.tap() }
        XCTAssertEqual(app.textFields["countInput"].firstMatch.value as? String, "7")
        let editSheet = app.navigationBars["Edit Entry"]
        tap(editSheet.buttons["Save"])
        XCTAssertTrue(editSheet.waitForNonExistence(timeout: 5))

        app.terminate()
        app.launch()
        XCTAssertTrue(row.waitForExistence(timeout: 12))
        XCTAssertTrue(row.label.contains("7 of 500"), row.label)
        tap(app.buttons["Profile"].firstMatch)
        let accountChoice = app.buttons["Sign in to an account"]
        for _ in 0..<4 where !accountChoice.isHittable {
            app.collectionViews.firstMatch.swipeUp()
        }
        tap(accountChoice)
        XCTAssertTrue(app.buttons["sign-in-button"].waitForExistence(timeout: 5))
        tap(guest)
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        XCTAssertTrue(row.label.contains("7 of 500"), row.label)

        capture(app, "Guest tally after relaunch and account chooser")
    }

    private func capture(_ app: XCUIApplication, _ name: String) {
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    private func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.waitForExistence(timeout: 10), file: file, line: line)
        element.tap()
    }
}
