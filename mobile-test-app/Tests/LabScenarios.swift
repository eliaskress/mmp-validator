import LabIntegration

enum LabScenarios {
    enum Failure: Error { case expectation(String) }

    static func check(_ condition: @autoclosure () -> Bool, _ description: String) throws {
        guard condition() else { throw Failure.expectation(description) }
    }

    static func readinessBeforeConsent() throws {
        let lab = Lab()
        lab.markSDKReady()
        try check(lab.providers.allSatisfy { $0.sessions == 0 }, "Readiness alone must not start tracking")
        lab.grantConsent()
        try check(lab.providers.allSatisfy { $0.sessions == 1 }, "All destinations start once consent is granted")
    }

    static func consentBeforeReadiness() throws {
        let lab = Lab()
        lab.grantConsent()
        try check(lab.appsFlyer.sessions == 0 && [lab.adjust, lab.branch, lab.singular].allSatisfy { $0.sessions == 1 }, "Adjust, Branch, and Singular can start before AppsFlyer readiness")
        lab.markSDKReady()
        lab.markSDKReady()
        lab.grantConsent()
        try check(lab.providers.allSatisfy { $0.sessions == 1 }, "Repeated callbacks must not start another session")
    }

    static func purchaseJourney() throws {
        let lab = Lab()
        lab.grantConsent()
        lab.markSDKReady()
        lab.tapPay()
        try check(lab.providers.allSatisfy { $0.purchases.isEmpty }, "Tapping Pay must not report a purchase")
        lab.cancelPayment()
        lab.confirmPayment()
        try check(lab.providers.allSatisfy { $0.purchases.isEmpty }, "Cancellation must not report a purchase")
        lab.tapPay()
        lab.confirmPayment()
        lab.confirmPayment()
        try check(lab.providers.allSatisfy { $0.purchases == [19.95] }, "Confirmation records one purchase per provider")
    }

    static func pendingConsentAndReset() throws {
        let lab = Lab()
        lab.tapPay()
        lab.confirmPayment()
        lab.denyConsent()
        lab.markSDKReady()
        try check(lab.consentDenied && lab.providers.allSatisfy { $0.sessions == 0 }, "Denied consent must hold all destinations")
        lab.grantConsent()
        try check(lab.providers.allSatisfy { $0.purchases.isEmpty }, "Pre-consent purchases must not flush later")
        lab.tapPay()
        lab.confirmPayment()
        lab.reset()
        try check(lab.checkout.state == .idle, "Reset must restore the checkout")
        try check(!lab.analytics.consentGranted && !lab.analytics.sdkReady && !lab.consentDenied, "Reset must restore both gates")
        try check(lab.providers.allSatisfy { $0.purchases.isEmpty }, "Reset must clear captured events")
    }
}
