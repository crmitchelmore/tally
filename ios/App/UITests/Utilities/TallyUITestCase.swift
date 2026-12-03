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
        let currentValue = field.value as? String ?? ""
        let characterCount = currentValue == field.placeholderValue ? 0 : currentValue.count
        // Move the insertion point past the existing digits without relying on text selection.
        for _ in 0..<characterCount {
            typeKey(XCUIKeyboardKey.rightArrow.rawValue, modifierFlags: [])
        }
        let deletions = String(repeating: XCUIKeyboardKey.delete.rawValue, count: characterCount)
        typeText(deletions + text)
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
