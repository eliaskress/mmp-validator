# Blue Jetty MMP SDK Validator

This alpha checks selected Swift source for startup, consent, purchase-event and deep-link wiring for AppsFlyer, Adjust, Branch and Singular. The CLI reports the source path from your configured app entry points to the SDK calls.

## Run the lab

Use macOS with Node.js 22 or newer and the Swift command-line tools (`swiftc`). The lab checks are qualified on Apple Swift 5.8.1 and 6.1.2. Download the versioned archive and checksum from the [GitHub prerelease](https://github.com/eliaskress/mmp-validator/releases/tag/v0.5.0-alpha.1). Run these commands from the download directory.

```sh
shasum -a 256 -c SHA256SUMS
tools="$(mktemp -d)"
npm install --offline --ignore-scripts --no-audit --no-fund --prefix "$tools" ./bluejetty-mmp-validator-0.5.0-alpha.1.tgz
lab="$tools/node_modules/@bluejetty/mmp-validator/mobile-test-app"
"$tools/node_modules/.bin/bj-mmp" scan --root "$lab" --config "$lab/validator-policy.json" --check
```

The clean lab reports complete source coverage and 27 verified checks. The [SwiftUI lab guide](mobile-test-app/README.md) explains how to open the project in Xcode and run the lab scenarios. The lab uses local SDK doubles.

To test from a source checkout, run `npm test` and `node src/cli.mjs scan --root mobile-test-app --config mobile-test-app/validator-policy.json --check`.

## Scan your app

Copy the example policy into your checkout. Select the release source files or directories explicitly, enter your pinned SDK versions, and name the functions that represent the expected startup, successful payment, and disallowed payment outcomes. For startup guards, list the booleans that the app policy requires. Call paths use qualified names such as `Checkout.paymentConfirmed`. Use `--format json` for CI and add `--check` to enable failure exit codes. Exit 1 means a confirmed violation. Exit 2 means evidence was incomplete or the command could not run.

| Provider | Candidate rules exercised by the fixtures |
| --- | --- |
| AppsFlyer iOS SDK 7 | Direct singleton initialization, session listener registration, startup through the listener or a declared readiness guard, app consent guards, literal purchase events, and literal payload shapes. |
| Adjust iOS SDK 5 | Direct SDK initialization, app consent guards, event tokens passed inline or through a local immutable guard binding, and purchase entry paths. |
| Branch iOS SDK 3 | `Branch.getInstance().initSession`, app consent guards, and standard Branch events logged inline or from a local immutable event binding. Tested with a 3.15.0 policy. |
| Singular iOS SDK 12 | `Singular.start`, app consent guards, and literal named `customRevenue` calls with currency and amount checks. Tested with a 12.17.0 policy. |

Swift targets that expose Singular through a bridging header can declare it with `"bridgingHeader": "App/App-Bridging-Header.h"`. The scanner recognizes a direct `#import <Singular/Singular.h>` in that file. The Branch and Singular rules cover the forms above. For example, Branch Scene SDK session variants and Singular StoreKit overloads need separate fixtures.

Provider references [Branch iOS integration](https://help.branch.io/developer-hub/ios-basic-integration) · [Branch events](https://help.branch.io/developer-hub/docs/create-branch-objects-and-events) · [Singular methods](https://support.singular.net/hc/en-us/articles/42098675713819-iOS-SDK-Methods-Reference)


The scanner uses Swift's parse tree and resolves a restricted set of direct calls and wrappers. Evidence links to enclosing function declarations. The app configuration supplies target membership, dependency versions, and the business meaning of trigger functions. Resolve source membership and compiler conditions before supplying the file list. Conditional compilation, overloaded or dynamic calls, indirect SDK receivers, and general dataflow require further qualification. Fixtures exercise source patterns. Device dispatch and provider receipt require their own evidence.

## Audit iOS deep-link wiring

Add an optional `deepLink` policy to Branch 3, AppsFlyer 7, Adjust 5, or Singular 12. The [Branch and OneLink policy](examples/deep-links/policy.json) and [Adjust and Singular policy](examples/deep-links-parity/policy.json) declare release entitlements, expected hosts, the app entry points and input parameters, the provider registration and callback, and the app router. An overloaded Swift method can be selected by its argument labels, such as `AppDelegate.application(_:continue:restorationHandler:)`.

```sh
node src/cli.mjs scan --root examples/deep-links --config examples/deep-links/policy.json --check
node src/cli.mjs scan --root examples/deep-links-parity --config examples/deep-links-parity/policy.json --check
```

| Check | Source evidence |
| --- | --- |
| Associated Domains | The configured entitlements plist contains each declared `applinks:` host. |
| Entry forwarding | Each configured launch, Universal Link, or URL-scheme entry passes its declared input to the provider SDK in a supported form. |
| Callback registration | Branch and AppsFlyer connect their SDK callbacks. Adjust and Singular register the handler on the config actually passed to the SDK. |
| Routing handoff | The provider callback passes its payload or a supported derived URL to the configured router. |
| Success guard | The route requires the provider’s success evidence, such as a Branch click, a found AppsFlyer result, a present deferred Adjust URL, or a Singular URL unwrapped from `getDeepLink()`. |

The fixtures use local configuration and simple Swift guards. Adjust traces `NSUserActivity.webpageURL` or a URL-scheme input through `ADJDeeplink` and checks forwarding via `processDeeplink` or `processAndResolve`. Its routing checks cover the deferred delegate. Singular traces `userActivity` and `openUrl` on the same local config sent to `Singular.start`, checks a named handler or inline handler closure, and traces the value returned by `getDeepLink()`. Dynamic forwarding, unsupported guard expressions, and ambiguous callbacks report unresolved. The entitlements check reads the provided release file using macOS `plutil`. Serving the association file, signing the app with those entitlements, SDK delivery, deferred installs, and actual screen navigation require separate checks.

[Apple Associated Domains](https://developer.apple.com/documentation/xcode/supporting-associated-domains) · [Branch iOS setup](https://help.branch.io/developer-hub/ios-basic-integration) · [AppsFlyer Unified Deep Linking](https://dev.appsflyer.com/hc/docs/dl_ios_unified_deep_linking) · [Adjust direct links](https://dev.adjust.com/en/sdk/ios/features/deep-links/direct) · [Adjust deferred links](https://dev.adjust.com/en/sdk/ios/features/deep-links/deferred) · [Singular deep links](https://support.singular.net/hc/en-us/articles/36197770789915-iOS-SDK-Supporting-Deep-Links)

## Give alpha feedback

Use the [alpha feedback template](https://github.com/eliaskress/mmp-validator/issues/new?template=alpha-feedback.md). Include your Swift and SDK versions, the rule ID, the expected and actual result, and a minimal synthetic example if possible. Keep customer source, credentials, app identifiers and full reports out of public issues.

The alpha runs locally without credentials and does not upload source or reports. An unresolved finding means the configured requirement could not be verified with the source and tracing rules available. SDK delivery and device behavior require runtime testing.

[MIT license](LICENSE)
