import AppsFlyerLib
import AdjustSdk
import BranchSDK
import Singular

public final class Analytics {
    public private(set) var consentGranted = false
    public private(set) var sdkReady = false
    private var appsFlyerStarted = false
    private var adjustStarted = false
    private var branchStarted = false
    private var singularStarted = false

    public init() {}

    public func launch() {
        AppsFlyerLib.shared().initialize(devKey: "fixture", appId: "123")
        AppsFlyerLib.shared().registerSessionReadyListener { [weak self] in
            self?.handleReadiness()
        }
    }

    private func handleReadiness() {
        sdkReady = true
        startAppsFlyerIfAllowed()
    }

    public func grantConsent() {
        consentGranted = true
        startAppsFlyerIfAllowed()
        startAdjustIfAllowed()
        startBranchIfAllowed()
        startSingularIfAllowed()
    }

    private func startAppsFlyerIfAllowed() {
        guard consentGranted, sdkReady else { return }
        guard !appsFlyerStarted else { return }
        AppsFlyerLib.shared().start()
        appsFlyerStarted = true
    }

    private func startAdjustIfAllowed() {
        guard consentGranted else { return }
        guard !adjustStarted else { return }
        Adjust.initSdk(ADJConfig(appToken: "fixture", environment: ADJEnvironmentSandbox))
        adjustStarted = true
    }

    public func trackAppsFlyerPurchase() {
        guard consentGranted, appsFlyerStarted else { return }
        AppsFlyerLib.shared().logEvent("af_purchase", withValues: ["af_revenue": 19.95, "af_currency": "USD"])
    }

    public func trackAdjustPurchase() {
        guard consentGranted, adjustStarted else { return }
        guard let event = ADJEvent(eventToken: "abc123") else { return }
        event.setRevenue(19.95, currency: "USD")
        Adjust.trackEvent(event)
    }

    private func startBranchIfAllowed() {
        guard consentGranted else { return }
        guard !branchStarted else { return }
        Branch.getInstance().initSession(launchOptions: nil) { _, _ in }
        branchStarted = true
    }

    private func startSingularIfAllowed() {
        guard consentGranted else { return }
        guard !singularStarted else { return }
        Singular.start(SingularConfig(apiKey: "fixture", andSecret: "fixture"))
        singularStarted = true
    }

    public func trackBranchPurchase() {
        guard consentGranted, branchStarted else { return }
        let event = BranchEvent.standardEvent(.purchase)
        event.revenue = 19.95
        event.logEvent()
    }

    public func trackSingularPurchase() {
        guard consentGranted, singularStarted else { return }
        Singular.customRevenue("purchase", currency: "USD", amount: 19.95)
    }
}
