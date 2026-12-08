# MMP SDK Lab

A SwiftUI test app for the Blue Jetty MMP validator. The app uses offline AppsFlyer, Adjust, Branch, and Singular test doubles to record sessions and purchase calls. The checkout is simulated and needs no credentials, payment provider, or network connection.

## Run on iPhone Simulator

Open [MMPSDKLab.xcodeproj](MMPSDKLab.xcodeproj) in full Xcode, select the **MMPSDKLab** scheme and an iOS 16 or newer simulator, then press **Run**. For a physical iPhone, select your signing team in Xcode and use a bundle identifier you control.

| Try this | Expected outcome |
| --- | --- |
| Signal readiness, then grant consent | All session counts stay at zero until consent. Each provider then records one session start. |
| Reset, then grant consent first | Adjust, Branch, and Singular start immediately. AppsFlyer starts after you signal readiness. |
| Tap Pay, then cancel | All purchase counts stay at zero. |
| Tap Pay, then confirm | Once all providers are started, each records one purchase for USD 19.95. |
| Reset, deny consent, then confirm | All purchase counts stay at zero, including after you grant consent and signal readiness. |

## Run the checks

From this directory, compile and execute the four acceptance scenarios with Swift command-line tools on macOS.

```sh
./scripts/check-core.sh
```

Full Xcode also supports `swift test` for the same scenarios.

Run the Blue Jetty source audit against the Swift integration used by the app.

```sh
node ../src/cli.mjs scan --root . --config validator-policy.json
```

The source audit traces the readiness callback and purchase methods through the app’s integration files. The executable scenarios separately exercise the same paths against the offline SDK doubles.

The UI counters reflect calls accepted by the test doubles. A vendor sandbox run would need the real vendor SDKs and isolated test-app credentials. Provider receipt and attribution require separate evidence from those services.
