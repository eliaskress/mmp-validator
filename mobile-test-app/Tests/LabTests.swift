import XCTest

final class LabTests: XCTestCase {
    func testReadinessBeforeConsent() throws { try LabScenarios.readinessBeforeConsent() }
    func testConsentBeforeReadiness() throws { try LabScenarios.consentBeforeReadiness() }
    func testPurchaseJourney() throws { try LabScenarios.purchaseJourney() }
    func testPendingConsentAndReset() throws { try LabScenarios.pendingConsentAndReset() }
}
