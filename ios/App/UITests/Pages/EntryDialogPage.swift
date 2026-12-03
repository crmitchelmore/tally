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
        app.replaceText(in: countInput, with: count, file: file, line: line)
        XCTAssertEqual(countInput.value as? String, count, file: file, line: line)
    }

    func setCountWithIncrementButtons(_ count: Int, file: StaticString = #filePath, line: UInt = #line) {
        guard countInput.waitForExistence(timeout: 5),
              let value = countInput.value as? String, let current = Int(value), current <= count else {
            XCTFail("The simple count cannot be increased to \(count)", file: file, line: line)
            return
        }

        var remaining = count - current
        for increment in [100, 10, 1] {
            let button = app.buttons["+\(increment)"].firstMatch
            for _ in 0..<(remaining / increment) {
                button.tap()
            }
            remaining %= increment
        }
        XCTAssertEqual(countInput.value as? String, String(count), file: file, line: line)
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
    
    func save(file: StaticString = #filePath, line: UInt = #line) {
        let keyboard = app.keyboards.firstMatch
        let dismissKeyboard = keyboard.buttons.matching(
            NSPredicate(format: "label ==[c] %@ OR label ==[c] %@", "Dismiss Keyboard", "Hide Keyboard")
        ).firstMatch
        if dismissKeyboard.isHittable {
            // The iPad sheet moves as the keyboard retracts. Resolve the save target afterwards.
            dismissKeyboard.tap()
            let hidden = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == false"),
                                                       object: dismissKeyboard)
            guard XCTWaiter.wait(for: [hidden], timeout: 5) == .completed else {
                XCTFail("The entry keyboard remained tappable", file: file, line: line)
                return
            }
        }

        let inline = app.buttons["saveEntryButton"].firstMatch
        let toolbar = app.buttons["addEntryNavButton"].firstMatch
        if toolbar.isHittable {
            toolbar.tap()
        } else {
            let sheet = app.scrollViews["addEntrySheet"]
            sheet.swipeDown()
            if toolbar.isHittable {
                toolbar.tap()
            } else {
                if !inline.isHittable {
                    sheet.swipeUp()
                }
                // The iPad sheet can move again while the floating keyboard docks.
                // Wait for the inline control to settle before resolving the single tap.
                var lastFrame: CGRect?
                var stableSince = ProcessInfo.processInfo.systemUptime
                let settled = NSPredicate { _, _ in
                    let button = app.buttons["saveEntryButton"].firstMatch
                    guard button.exists, button.isEnabled, button.isHittable else {
                        lastFrame = nil
                        return false
                    }
                    let frame = button.frame
                    let now = ProcessInfo.processInfo.systemUptime
                    guard !frame.isEmpty, lastFrame == frame else {
                        lastFrame = frame
                        stableSince = now
                        return false
                    }
                    return now - stableSince >= 0.5
                }
                let ready = XCTNSPredicateExpectation(predicate: settled, object: nil)
                guard XCTWaiter.wait(for: [ready], timeout: 6) == .completed else {
                    XCTFail("The inline save control did not settle into a tappable position", file: file, line: line)
                    return
                }
                app.buttons["saveEntryButton"].firstMatch.tap()
            }
        }
        let dismissed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"),
                                                   object: countInput)
        XCTAssertEqual(XCTWaiter.wait(for: [dismissed], timeout: 10), .completed,
                       "Saving should dismiss the entry sheet", file: file, line: line)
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
