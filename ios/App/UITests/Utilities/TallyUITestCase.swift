import XCTest

/// Base class for all UI tests with common setup and utilities
class TallyUITestCase: XCTestCase {
    var app: XCUIApplication!
    
    /// Override to return false if test requires authentication (not offline mode)
    var useOfflineMode: Bool { true }
    
    override func setUpWithError() throws {
        try super.setUpWithError()
        continueAfterFailure = false
        
        app = XCUIApplication()
        app.launchArguments = ["--uitesting", "--reset-offline-mode"]
        
        // Use offline mode for most tests (faster, no auth required)
        if useOfflineMode {
            app.launchArguments.append("--offline-mode")
        }
        
        app.launchArguments.append("--clear-data")
        
        // Pass environment variables for test credentials
        if let email = ProcessInfo.processInfo.environment["TEST_USER_EMAIL"] {
            app.launchEnvironment["TEST_USER_EMAIL"] = email
        }
        if let password = ProcessInfo.processInfo.environment["TEST_USER_PASSWORD"] {
            app.launchEnvironment["TEST_USER_PASSWORD"] = password
        }
        
        app.launch()
    }
    
    override func tearDownWithError() throws {
        app = nil
        try super.tearDownWithError()
    }
    
    // MARK: - Wait Helpers
    
    func waitForElement(_ element: XCUIElement, timeout: TimeInterval = 10) -> Bool {
        element.waitForExistence(timeout: timeout)
    }
    
    func waitAndTap(_ element: XCUIElement, timeout: TimeInterval = 10) {
        XCTAssertTrue(waitForElement(element, timeout: timeout), "Element not found: \(element)")
        element.tap()
    }
    
    func enter25AfterClearingInitialCount(in field: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(field.waitForExistence(timeout: 5), file: file, line: line)
        XCTAssertEqual(field.value as? String, "1", "Expected the initial count", file: file, line: line)
        field.tap()
        app.typeKey(XCUIKeyboardKey.rightArrow.rawValue, modifierFlags: [])
        app.typeKey(XCUIKeyboardKey.delete.rawValue, modifierFlags: [])

        let cleared = NSPredicate { _, _ in
            guard field.exists else { return false }
            guard let value = field.value as? String else { return false }
            return value.isEmpty || (value == "0" && field.placeholderValue == "0")
        }
        let expectation = XCTNSPredicateExpectation(predicate: cleared, object: nil)
        guard XCTWaiter.wait(for: [expectation], timeout: 5) == .completed else {
            XCTFail("Deleting the initial 1 did not clear the count field", file: file, line: line)
            return
        }

        app.typeText("25")
        XCTAssertEqual(field.value as? String, "25", file: file, line: line)
    }

    // MARK: - Accessibility Helpers
    
    func element(withIdentifier identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier]
    }
    
    func button(withLabel label: String) -> XCUIElement {
        app.buttons[label]
    }
    
    func staticText(containing text: String) -> XCUIElement {
        app.staticTexts.containing(NSPredicate(format: "label CONTAINS[c] %@", text)).firstMatch
    }
}

extension XCUIApplication {
    func replaceText(in field: XCUIElement, with text: String, file: StaticString = #filePath, line: UInt = #line) {
        guard field.waitForExistence(timeout: 5) else {
            XCTFail("Text field did not appear", file: file, line: line)
            return
        }
        field.tap()
        // A triple tap selects the whole paragraph, including grouped digits.
        // Send typing to the focused responder so the field keeps that selection.
        field.tap(withNumberOfTaps: 3, numberOfTouches: 1)
        typeText(text)
    }
}

// MARK: - Test Data

enum TestData {
    static let challengeName = "Push-ups"
    static let challengeTarget = "10000"
    static let entryCount = "50"
    
    static let testEmail = ProcessInfo.processInfo.environment["TEST_USER_EMAIL"] ?? "test@example.com"
    static let testPassword = ProcessInfo.processInfo.environment["TEST_USER_PASSWORD"] ?? "TestPass123!"
}
