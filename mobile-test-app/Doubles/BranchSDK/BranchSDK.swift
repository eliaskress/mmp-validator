public final class Branch {
    private static let instance = Branch()
    public private(set) var startCount = 0
    public private(set) var purchases: [Double] = []

    public static func getInstance() -> Branch { instance }

    public func initSession(launchOptions: [String: Any]?, registerDeepLinkHandler: ([String: Any]?, Error?) -> Void) {
        startCount += 1
        registerDeepLinkHandler(nil, nil)
    }

    fileprivate func recordPurchase(_ amount: Double) {
        guard startCount > 0 else { return }
        purchases.append(amount)
    }

    public func reset() {
        startCount = 0
        purchases.removeAll()
    }
}

public final class BranchEvent {
    public enum StandardEvent { case purchase }
    public var revenue: Double = 0

    public static func standardEvent(_ event: StandardEvent) -> BranchEvent { BranchEvent() }

    public func logEvent() {
        Branch.getInstance().recordPurchase(revenue)
    }
}
