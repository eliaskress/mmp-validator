import AppsFlyerLib
import AdjustSdk
import BranchSDK
import Singular

public struct ProviderSummary: Equatable {
    public let sessions: Int
    public let purchases: [Double]
}

public final class Lab {
    public private(set) var analytics = Analytics()
    public private(set) var checkout: Checkout
    public private(set) var consentDenied = false
    public private(set) var history: [String] = []

    public init() {
        checkout = Checkout(analytics: analytics)
        reset()
    }

    public var appsFlyer: ProviderSummary {
        ProviderSummary(sessions: AppsFlyerLib.shared().startCount, purchases: AppsFlyerLib.shared().purchases)
    }

    public var adjust: ProviderSummary {
        ProviderSummary(sessions: Adjust.startCount, purchases: Adjust.purchases)
    }

    public var branch: ProviderSummary {
        ProviderSummary(sessions: Branch.getInstance().startCount, purchases: Branch.getInstance().purchases)
    }

    public var singular: ProviderSummary {
        ProviderSummary(sessions: Singular.startCount, purchases: Singular.purchases)
    }

    public var providers: [ProviderSummary] {
        [appsFlyer, adjust, branch, singular]
    }

    public func reset() {
        AppsFlyerLib.shared().reset()
        Adjust.reset()
        Branch.getInstance().reset()
        Singular.reset()
        analytics = Analytics()
        consentDenied = false
        checkout = Checkout(analytics: analytics)
        analytics.launch()
        history = ["Launched with consent and readiness pending."]
    }

    public func markSDKReady() {
        AppsFlyerLib.shared().simulateSessionReady()
        history.insert("AppsFlyer signaled readiness.", at: 0)
    }

    public func grantConsent() {
        consentDenied = false
        analytics.grantConsent()
        history.insert("Tracking consent granted.", at: 0)
    }

    public func denyConsent() {
        guard !analytics.consentGranted else { return }
        consentDenied = true
        history.insert("Tracking consent denied.", at: 0)
    }

    public func tapPay() {
        checkout.payTapped()
        history.insert("Tapped Pay. Awaiting a result.", at: 0)
    }

    public func cancelPayment() {
        guard checkout.state == .pending else { return }
        checkout.paymentCanceled()
        history.insert("Payment canceled.", at: 0)
    }

    public func confirmPayment() {
        guard checkout.state == .pending else { return }
        let before = providers.reduce(0) { $0 + $1.purchases.count }
        checkout.paymentConfirmed()
        let count = providers.reduce(0) { $0 + $1.purchases.count } - before
        history.insert("Payment confirmed. Purchase calls recorded: \(count).", at: 0)
    }
}
