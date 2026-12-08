import UIKit
import BranchSDK
import AppsFlyerLib

final class BranchLinks {
    var consentGranted = false

    func launch(_ launchOptions: [UIApplication.LaunchOptionsKey: Any]?) {
        guard consentGranted else { return }
        Branch.getInstance().initSession(launchOptions: launchOptions) { [weak self] payload, error in
            self?.handle(payload, error)
        }
    }

    func application(_ app: UIApplication, continue activity: NSUserActivity,
                     restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        Branch.getInstance().continue(activity)
        return true
    }

    func application(_ app: UIApplication, open url: URL,
                     options: [UIApplication.OpenURLOptionsKey: Any]) -> Bool {
        Branch.getInstance().application(app, open: url, options: options)
        return true
    }

    func handle(_ payload: [AnyHashable: Any]?, _ error: Error?) {
        guard error == nil else { return }
        guard payload?["+clicked_branch_link"] as? Bool == true else { return }
        DestinationRouter.openBranch(payload)
    }
}

final class OneLinks: NSObject, DeepLinkDelegate {
    var consentGranted = false

    func launch(_ launchOptions: [UIApplication.LaunchOptionsKey: Any]?) {
        AppsFlyerLib.shared().initialize(devKey: "offline-fixture", appId: "123")
        AppsFlyerLib.shared().deepLinkDelegate = self
        AppsFlyerLib.shared().handleLaunchOptions(launchOptions)
        AppsFlyerLib.shared().registerSessionReadyListener { [weak self] in
            self?.start()
        }
    }

    private func start() {
        guard consentGranted else { return }
        AppsFlyerLib.shared().start()
    }

    func application(_ app: UIApplication, continue activity: NSUserActivity,
                     restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        AppsFlyerLib.shared().continue(activity, restorationHandler: nil)
        return true
    }

    func application(_ app: UIApplication, open url: URL,
                     options: [UIApplication.OpenURLOptionsKey: Any]) -> Bool {
        AppsFlyerLib.shared().handleOpen(url, options: options)
        return true
    }

    func didResolveDeepLink(_ result: DeepLinkResult) {
        guard result.status == .found else { return }
        DestinationRouter.openOneLink(result)
    }
}

enum DestinationRouter {
    static func openBranch(_ payload: [AnyHashable: Any]?) {}
    static func openOneLink(_ result: DeepLinkResult) {}
}
