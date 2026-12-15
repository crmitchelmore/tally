import XCTest

final class GuestJourneyTests: XCTestCase {
    func testGuestCanCreateCountEditAndReturnAfterRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--uitesting", "--privacy-testing", "--reset-offline-mode", "--clear-data"]
        app.launch()
        tap(app.buttons["privacy_decline"])

        let guest = app.buttons["continue-offline-button"]
        XCTAssertEqual(guest.label, "Continue without an account")
        tap(guest)
        tap(app.buttons["create-challenge-button"])
        tap(app.buttons["reading-idea"])
        tap(app.buttons["save-challenge-button"])

        let name = "Read a little every day"
        tap(app.buttons["increment-\(name)"])
        let row = app.buttons["open-challenge-\(name)"]
        tap(row)
        let total = app.staticTexts["challenge-total-count"]
        XCTAssertEqual(total.label, "1")
        let edit = app.buttons.matching(identifier: "Edit entry").firstMatch
        for _ in 0..<8 where !edit.isHittable {
            // Scroll the detail pane even when the iPad sidebar is visible.
            let top = app.coordinate(withNormalizedOffset: CGVector(dx: 0.78, dy: 0.32))
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.78, dy: 0.78))
                .press(forDuration: 0.05, thenDragTo: top)
        }
        tap(edit)
        app.replaceText(in: app.textFields["countInput"].firstMatch, with: "7")
        tap(app.navigationBars["Edit Entry"].buttons["Save"])

        app.terminate()
        app.launchArguments = []
        app.launch()
        XCTAssertTrue(row.waitForExistence(timeout: 12))
        XCTAssertTrue(row.label.contains("7 of 500"), row.label)
        tap(app.buttons["Profile"].firstMatch)
        tap(app.buttons["Sign in to an account"])
        XCTAssertTrue(app.buttons["sign-in-button"].waitForExistence(timeout: 5))
        tap(guest)
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        XCTAssertTrue(row.label.contains("7 of 500"), row.label)

        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Guest tally after relaunch and account chooser"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    private func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.waitForExistence(timeout: 10), file: file, line: line)
        element.tap()
    }
}
