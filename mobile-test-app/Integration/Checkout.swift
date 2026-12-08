public final class Checkout {
    public enum State: String {
        case idle = "Ready"
        case pending = "Payment pending"
        case paid = "Payment confirmed"
        case canceled = "Payment canceled"
    }

    public private(set) var state = State.idle
    private let analytics: Analytics

    public init(analytics: Analytics) { self.analytics = analytics }

    public func payTapped() {
        state = .pending
    }

    public func paymentCanceled() {
        state = .canceled
    }

    public func paymentConfirmed() {
        guard state == .pending else { return }
        state = .paid
        analytics.trackAppsFlyerPurchase()
        analytics.trackAdjustPurchase()
        analytics.trackBranchPurchase()
        analytics.trackSingularPurchase()
    }
}
