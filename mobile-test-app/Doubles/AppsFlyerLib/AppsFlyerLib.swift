public final class AppsFlyerLib {
    private static let instance = AppsFlyerLib()

    public private(set) var isInitialized = false
    public private(set) var startCount = 0
    public private(set) var purchases: [Double] = []
    private var ready: (() -> Void)?

    public static func shared() -> AppsFlyerLib { instance }

    public func initialize(devKey: String, appId: String) {
        isInitialized = !devKey.isEmpty && !appId.isEmpty
    }

    public func registerSessionReadyListener(_ handler: @escaping () -> Void) {
        ready = handler
    }

    public func simulateSessionReady() {
        guard isInitialized else { return }
        ready?()
    }

    public func start() {
        guard isInitialized else { return }
        startCount += 1
    }

    public func logEvent(_ name: String, withValues values: [String: Any]) {
        guard startCount > 0, name == "af_purchase", let revenue = values["af_revenue"] as? Double else { return }
        purchases.append(revenue)
    }

    public func reset() {
        isInitialized = false
        startCount = 0
        purchases.removeAll()
        ready = nil
    }
}
