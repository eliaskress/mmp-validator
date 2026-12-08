public struct SingularConfig {
    fileprivate let valid: Bool

    public init(apiKey: String, andSecret: String) {
        valid = !apiKey.isEmpty && !andSecret.isEmpty
    }
}

public enum Singular {
    public private(set) static var startCount = 0
    public private(set) static var purchases: [Double] = []

    @discardableResult
    public static func start(_ config: SingularConfig) -> Bool {
        guard config.valid else { return false }
        startCount += 1
        return true
    }

    public static func customRevenue(_ name: String, currency: String, amount: Double) {
        guard startCount > 0, name == "purchase", currency == "USD" else { return }
        purchases.append(amount)
    }

    public static func reset() {
        startCount = 0
        purchases.removeAll()
    }
}
