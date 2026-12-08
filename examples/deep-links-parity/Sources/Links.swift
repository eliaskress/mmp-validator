import UIKit
import AdjustSdk
import Singular

final class AdjustLinks: NSObject, AdjustDelegate {
    var consentGranted = false

    func launch() {
        guard consentGranted else { return }
        let config = ADJConfig(appToken: "offline-fixture", environment: ADJEnvironmentSandbox)
        config?.delegate = self
        Adjust.initSdk(config)
    }

    func application(_ app: UIApplication, continue activity: NSUserActivity,
                     restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        guard let url = activity.webpageURL else { return false }
        guard let link = ADJDeeplink(deeplink: url) else { return false }
        Adjust.processDeeplink(link)
        return true
    }

    func application(_ app: UIApplication, open url: URL,
                     options: [UIApplication.OpenURLOptionsKey: Any]) -> Bool {
        guard let link = ADJDeeplink(deeplink: url) else { return false }
        Adjust.processDeeplink(link)
        return true
    }

    func adjustDeferredDeeplinkReceived(_ url: URL?) -> Bool {
        guard let destination = url else { return false }
        DestinationRouter.openAdjust(destination)
        return false
    }
}

final class SingularLinks {
    var consentGranted = false

    func launch() {
        guard consentGranted else { return }
        let config = SingularConfig(apiKey: "offline-fixture", andSecret: "offline-fixture")
        config.singularLinksHandler = { [weak self] params in
            self?.resolved(params)
        }
        Singular.start(config)
    }

    func application(_ app: UIApplication, continue activity: NSUserActivity,
                     restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        guard consentGranted else { return false }
        let config = SingularConfig(apiKey: "offline-fixture", andSecret: "offline-fixture")
        config.userActivity = activity
        config.singularLinksHandler = resolved
        Singular.start(config)
        return true
    }

    func application(_ app: UIApplication, open url: URL,
                     options: [UIApplication.OpenURLOptionsKey: Any]) -> Bool {
        guard consentGranted else { return false }
        let config = SingularConfig(apiKey: "offline-fixture", andSecret: "offline-fixture")
        config.openUrl = url
        config.singularLinksHandler = resolved
        Singular.start(config)
        return true
    }

    func resolved(_ params: SingularLinkParams?) {
        guard let destination = params?.getDeepLink() else { return }
        DestinationRouter.openSingular(destination)
    }
}

enum DestinationRouter {
    static func openAdjust(_ destination: URL) {}
    static func openSingular(_ destination: String) {}
}
