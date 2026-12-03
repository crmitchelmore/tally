import CoreGraphics
import CoreImage
import ImageIO
import UIKit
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
        // Tap to the right of the centered digit so keypad Delete has a digit to its left.
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        func sendKey(_ label: String, fallback: String) {
            let appFrame = app.frame
            let matchingKey = NSPredicate(format: "label ==[c] %@ OR identifier ==[c] %@", label, label)
            var tapPoint: CGPoint?
            let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                for keyboard in self.app.keyboards.allElementsBoundByIndex {
                    let visibleKeyboard = keyboard.frame.intersection(appFrame)
                    guard !visibleKeyboard.isEmpty else { continue }
                    let key = keyboard.keys.matching(matchingKey).firstMatch
                    guard key.exists else { continue }
                    let frame = key.frame
                    let center = CGPoint(x: frame.midX, y: frame.midY)
                    guard !frame.isEmpty, visibleKeyboard.contains(center) else { continue }
                    tapPoint = center
                    return true
                }
                return false
            }, object: nil)
            if XCTWaiter.wait(for: [ready], timeout: 3) == .completed, let tapPoint {
                // The system keyboard may publish a frame without a valid activation point.
                app.coordinate(withNormalizedOffset: .zero)
                    .withOffset(CGVector(dx: tapPoint.x - appFrame.minX, dy: tapPoint.y - appFrame.minY))
                    .tap()
            } else {
                // Docked and floating keyboards do not always expose the same accessible keys.
                XCTContext.runActivity(named: "Keypad key \(label) was unavailable; typing into Count") { _ in
                    field.typeText(fallback)
                }
            }
        }
        sendKey("Delete", fallback: XCUIKeyboardKey.delete.rawValue)

        var lastCountState = "field snapshot unavailable"
        var placeholderFrame: CGRect?
        let cleared = NSPredicate { _, _ in
            placeholderFrame = nil
            guard let snapshot = try? field.snapshot(),
                  snapshot.elementType == .textField,
                  snapshot.identifier == "countInput",
                  snapshot.placeholderValue == "0" else {
                lastCountState = "could not read countInput with its zero placeholder"
                return false
            }
            lastCountState = snapshot.value.map { String(describing: $0) } ?? "<value unavailable>"
            let text = snapshot.value as? String
            if snapshot.value == nil || text == "0" {
                placeholderFrame = snapshot.frame
            }
            return text == ""
        }
        let expectation = XCTNSPredicateExpectation(predicate: cleared, object: nil)
        // An accessibility request can outlast the wait even when Delete already worked.
        let emptyValue = XCTWaiter.wait(for: [expectation], timeout: 5) == .completed || cleared.evaluate(with: nil)
        var visiblePlaceholder = false
        if !emptyValue, let placeholderFrame {
            // AX can report 0 for either state. Inspect the field once, after Delete.
            let screenshot = field.screenshot()
            let image = screenshot.image
            let pixels = image.cgImage
            let raster = pixels.map { "\($0.width)x\($0.height)" } ?? "unavailable"
            let rawScale = pixels.map {
                "\(CGFloat($0.width) / placeholderFrame.width)x\(CGFloat($0.height) / placeholderFrame.height)"
            } ?? "unavailable"
            let observation: String
            if let pixels, let orientation = Self.pixelOrientation(for: image.imageOrientation),
               let displayedPixels = Self.displayedCountImage(pixels, orientation: orientation) {
                let result = Self.inspectCountPlaceholder(in: displayedPixels, fieldSize: placeholderFrame.size)
                visiblePlaceholder = result.visible
                observation = "Displayed raster: \(displayedPixels.width)x\(displayedPixels.height); \(result.metrics)"
            } else {
                observation = "could not read pixels in displayed orientation"
            }
            if !visiblePlaceholder {
                XCTContext.runActivity(named: "Rejected post-Delete count image") { activity in
                    let metrics = XCTAttachment(string: """
                        AX value: \(lastCountState)
                        AX frame: \(placeholderFrame)
                        UIImage orientation raw value: \(image.imageOrientation.rawValue)
                        UIImage size: \(image.size); scale: \(image.scale); raw raster: \(raster)
                        Raw pixels per AX point (x, y): \(rawScale)
                        \(observation)
                        """)
                    metrics.name = "Count checkpoint metrics"
                    metrics.lifetime = .keepAlways
                    activity.add(metrics)
                    let capture = XCTAttachment(screenshot: screenshot)
                    capture.name = "Count field image evaluated after Delete"
                    capture.lifetime = .keepAlways
                    activity.add(capture)
                }
            }
        }
        guard emptyValue || visiblePlaceholder else {
            XCTFail("Could not verify an empty count or visible placeholder after Delete (AX value: \(lastCountState))",
                    file: file, line: line)
            return
        }

        for (digit, expected) in [("2", "2"), ("5", "25")] {
            sendKey(digit, fallback: digit)
            let actual = field.value as? String
            guard actual == expected else {
                XCTAssertEqual(actual, expected, "Count after entering \(digit)", file: file, line: line)
                return
            }
        }
    }

    private static func pixelOrientation(for orientation: UIImage.Orientation) -> CGImagePropertyOrientation? {
        switch orientation {
        case .up: return .up
        case .down: return .down
        case .left: return .left
        case .right: return .right
        case .upMirrored: return .upMirrored
        case .downMirrored: return .downMirrored
        case .leftMirrored: return .leftMirrored
        case .rightMirrored: return .rightMirrored
        @unknown default: return nil
        }
    }

    private static func displayedCountImage(_ image: CGImage, orientation: CGImagePropertyOrientation) -> CGImage? {
        guard orientation != .up else { return image }
        // Keep the raster's native resolution, including the screenshot's point rounding.
        let displayed = CIImage(cgImage: image).oriented(orientation)
        return CIContext().createCGImage(displayed, from: displayed.extent)
    }

    private static func inspectCountPlaceholder(in image: CGImage, fieldSize: CGSize)
        -> (visible: Bool, metrics: String) {
        // Only sample the centered, 48-point monospaced count glyph. The caret is colored;
        // the system placeholder uses muted neutral ink, unlike an entered digit.
        let width = 38
        let height = 42
        guard fieldSize.width >= CGFloat(width), fieldSize.height >= CGFloat(height) else {
            return (false, "AX field is smaller than the sample rectangle")
        }
        let scaleX = CGFloat(image.width) / fieldSize.width
        let scaleY = CGFloat(image.height) / fieldSize.height
        let scale = "frame-to-pixel scale: x=\(scaleX), y=\(scaleY)"
        guard abs(scaleX - scaleY) < 0.05 else { return (false, "\(scale); crop not attempted") }
        let crop = CGRect(x: (CGFloat(image.width) - CGFloat(width) * scaleX) / 2,
                          y: (CGFloat(image.height) - CGFloat(height) * scaleY) / 2,
                          width: CGFloat(width) * scaleX, height: CGFloat(height) * scaleY)
        guard let glyph = image.cropping(to: crop.integral),
              let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                      bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
              let data = context.data else { return (false, "\(scale); unreadable crop \(crop.integral)") }
        context.draw(glyph, in: CGRect(x: 0, y: 0, width: width, height: height))

        let pixels = data.assumingMemoryBound(to: UInt8.self)
        let background = (Double(pixels[0]) + Double(pixels[1]) + Double(pixels[2])) / 3
        let sample = "\(scale); crop \(crop.integral); background \(background)"
        guard background <= 48 || background >= 224 else { return (false, sample) }
        let range = max(background, 255 - background)
        var mutedInk = 0
        var strongInk = 0
        for index in stride(from: 0, to: width * height * 4, by: 4) {
            let red = Double(pixels[index])
            let green = Double(pixels[index + 1])
            let blue = Double(pixels[index + 2])
            guard max(red, green, blue) - min(red, green, blue) <= 18 else { continue }
            let contrast = abs((red + green + blue) / 3 - background) / range
            if (0.16...0.40).contains(contrast) { mutedInk += 1 }
            if contrast > 0.55 { strongInk += 1 }
        }
        let samples = width * height
        let visible = (samples * 12 / 100...samples * 45 / 100).contains(mutedInk) && strongInk < samples / 100
        return (visible, "\(sample); muted=\(mutedInk), strong=\(strongInk), samples=\(samples)")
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
