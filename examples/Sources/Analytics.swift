import AppsFlyerLib
import AdjustSdk

struct Analytics {
    static func trackPurchase() {
        AppsFlyerLib.shared().logEvent("af_purchase", withValues: ["af_revenue": 10])
        guard let event = ADJEvent(eventToken: "abc123") else { return }
        event.setRevenue(10, currency: "USD")
        Adjust.trackEvent(event)
    }
}
