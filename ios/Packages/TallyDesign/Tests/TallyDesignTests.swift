import SwiftUI
import UIKit
import XCTest
@testable import TallyDesign

final class TallyDesignTests: XCTestCase {
    func testColorTokensExist() {
        // Verify color tokens compile and are accessible
        XCTAssertNotNil(Color.tallyPaper)
        XCTAssertNotNil(Color.tallyInk)
        XCTAssertNotNil(Color.tallyAccent)
    }
    
    func testSelectionTextAndIndicatorsMeetContrastTargets() {
        for style: UIUserInterfaceStyle in [.light, .dark] {
            for contrast: UIAccessibilityContrast in [.normal, .high] {
                let traits = UITraitCollection(traitsFrom: [
                    UITraitCollection(userInterfaceStyle: style),
                    UITraitCollection(accessibilityContrast: contrast),
                ])
                let selectionInk = luminance(.tallySelectionInk, traits: traits)
                let selectedFill = luminance(.tallyAccentSubtle, traits: traits)
                let normalFill = luminance(.tallySurface, traits: traits)
                let paper = luminance(.tallyPaper, traits: traits)
                let onSelection = luminance(.tallyOnSelectionInk, traits: traits)
                let secondaryInk = luminance(.tallyInkSecondary, traits: traits)
                let paperTint = luminance(.tallyPaperTint, traits: traits)
                let minimumTextContrast = contrast == .high ? 7.0 : 4.5

                XCTAssertGreaterThanOrEqual(ratio(selectionInk, selectedFill), minimumTextContrast)
                XCTAssertGreaterThanOrEqual(ratio(selectionInk, normalFill), 3)
                XCTAssertGreaterThanOrEqual(ratio(selectionInk, paper), 3)
                XCTAssertGreaterThanOrEqual(ratio(selectionInk, onSelection), minimumTextContrast)
                XCTAssertGreaterThanOrEqual(ratio(secondaryInk, paperTint), 4.5)
            }
        }
    }

    private func luminance(_ color: Color, traits: UITraitCollection) -> Double {
        let resolved = UIColor(color).resolvedColor(with: traits)
        var red: CGFloat = 0
        var green: CGFloat = 0
        var blue: CGFloat = 0
        XCTAssertTrue(resolved.getRed(&red, green: &green, blue: &blue, alpha: nil))
        return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    }

    private func linear(_ channel: CGFloat) -> Double {
        let value = Double(channel)
        return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
    }

    private func ratio(_ first: Double, _ second: Double) -> Double {
        (max(first, second) + 0.05) / (min(first, second) + 0.05)
    }

    func testSpacingScale() {
        XCTAssertEqual(TallySpacing.xs, 4)
        XCTAssertEqual(TallySpacing.sm, 8)
        XCTAssertEqual(TallySpacing.base, 16)
        XCTAssertEqual(TallySpacing.lg, 24)
    }
}
