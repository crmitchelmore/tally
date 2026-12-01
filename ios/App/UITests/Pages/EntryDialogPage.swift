import XCTest

/// Page object for the Entry input dialog/sheet
struct EntryDialogPage {
    let app: XCUIApplication
    
    // MARK: - Elements
    
    var countInput: XCUIElement {
        app.textFields["countInput"].firstMatch
    }
    
    var incrementButton: XCUIElement {
        app.buttons["incrementButton"].firstMatch
    }
    
    var decrementButton: XCUIElement {
        app.buttons["decrementButton"].firstMatch
    }
    
    var datePicker: XCUIElement {
        app.datePickers["datePicker"].firstMatch.exists 
            ? app.datePickers["datePicker"].firstMatch
            : app.datePickers.firstMatch
    }
    
    var noteInput: XCUIElement {
        app.textFields["noteInput"].firstMatch.exists
            ? app.textFields["noteInput"].firstMatch
            : app.textViews["noteInput"].firstMatch
    }
    
    var saveButton: XCUIElement {
        let navigationButton = app.buttons["addEntryNavButton"].firstMatch
        if navigationButton.exists { return navigationButton }
        let byId = app.buttons["saveEntryButton"].firstMatch
        return byId.exists ? byId : app.buttons["Save"].firstMatch
    }
    
    var cancelButton: XCUIElement {
        app.buttons["Cancel"].firstMatch
    }
    
    // Feeling buttons
    var feelingGreat: XCUIElement { app.buttons["feelingGreat"].firstMatch }
    var feelingGood: XCUIElement { app.buttons["feelingGood"].firstMatch }
    var feelingOkay: XCUIElement { app.buttons["feelingOkay"].firstMatch }
    var feelingTough: XCUIElement { app.buttons["feelingTough"].firstMatch }
    
    // MARK: - Actions
    
    func enterCount(_ count: String, file: StaticString = #filePath, line: UInt = #line) {
        countInput.replaceText(with: count, file: file, line: line)
        XCTAssertEqual(countInput.value as? String, count, file: file, line: line)
    }

    func incrementCount() {
        incrementButton.tap()
    }
    
    func decrementCount() {
        decrementButton.tap()
    }
    
    func selectFeeling(_ feeling: String) {
        switch feeling.lowercased() {
        case "great": feelingGreat.tap()
        case "good": feelingGood.tap()
        case "okay": feelingOkay.tap()
        case "tough": feelingTough.tap()
        default: break
        }
    }
    
    func enterNote(_ note: String) {
        if noteInput.waitForExistence(timeout: 3) {
            noteInput.tap()
            noteInput.typeText(note)
        }
    }
    
    func addEntry(count: String) {
        enterCount(count)
        save()
    }
    
    func addEntry(count: String, note: String? = nil, feeling: String? = nil) {
        enterCount(count)
        if let note = note {
            enterNote(note)
        }
        if let feeling = feeling {
            selectFeeling(feeling)
        }
        save()
    }
    
    func save() {
        saveButton.tap()
    }
    
    func tapCancel() {
        cancelButton.tap()
    }
    
    // MARK: - Assertions
    
    func assertIsVisible(file: StaticString = #file, line: UInt = #line) {
        XCTAssertTrue(
            countInput.waitForExistence(timeout: 5),
            "Entry dialog should be visible",
            file: file,
            line: line
        )
    }
}
