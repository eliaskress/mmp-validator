import AppsFlyerLib
import AdjustSdk

struct App {
    let consentGranted: Bool
    func launch() {
        AppsFlyerLib.shared().initialize(devKey: "fixture", appId: "123")
        AppsFlyerLib.shared().registerSessionReadyListener {
            self.startWhenConsented()
        }
    }

    func startWhenConsented() {
        guard consentGranted else { return }
        AppsFlyerLib.shared().start()
    }

    func launchAdjust() {
        guard consentGranted else { return }
        Adjust.initSdk(ADJConfig(appToken: "fixture", environment: "sandbox"))
    }
}
