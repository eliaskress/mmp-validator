public let ADJEnvironmentSandbox = "sandbox"

public struct ADJConfig {
    public let environment: String

    public init?(appToken: String, environment: String) {
        guard !appToken.isEmpty else { return nil }
        self.environment = environment
    }
}

public final class ADJEvent {
    public let token: String
    public private(set) var revenue: Double?

    public init?(eventToken: String) {
        guard !eventToken.isEmpty else { return nil }
        token = eventToken
    }

    public func setRevenue(_ revenue: Double, currency: String) {
        guard currency == "USD" else { return }
        self.revenue = revenue
    }
}

public enum Adjust {
    public private(set) static var startCount = 0
    public private(set) static var purchases: [Double] = []

    public static func initSdk(_ config: ADJConfig?) {
        guard config?.environment == ADJEnvironmentSandbox else { return }
        startCount += 1
    }

    public static func trackEvent(_ event: ADJEvent?) {
        guard startCount > 0, event?.token == "abc123", let revenue = event?.revenue else { return }
        purchases.append(revenue)
    }

    public static func reset() {
        startCount = 0
        purchases.removeAll()
    }
}
