import LabIntegration
import SwiftUI

@main
struct MMPSDKLabApp: App {
    var body: some Scene {
        WindowGroup { LabView() }
    }
}

private final class LabModel: ObservableObject {
    let lab = Lab()

    func run(_ action: () -> Void) {
        objectWillChange.send()
        action()
    }
}

private struct LabView: View {
    @StateObject private var model = LabModel()

    private var lab: Lab { model.lab }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text("Run a simulated purchase and see which measurement calls each provider receives.")
                    Text("Offline simulation · No payments or analytics uploads")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                Section("First session") {
                    Button("Signal AppsFlyer readiness") { model.run(lab.markSDKReady) }
                        .disabled(lab.analytics.sdkReady)
                    Button("Grant tracking consent") { model.run(lab.grantConsent) }
                        .disabled(lab.analytics.consentGranted)
                    Button("Deny tracking consent") { model.run(lab.denyConsent) }
                        .disabled(lab.analytics.consentGranted || lab.consentDenied)
                    status("AppsFlyer readiness", lab.analytics.sdkReady ? "Ready" : "Pending")
                    status("Consent", consentStatus)
                }
                Section("Test checkout") {
                    status("Item", "Wave guide")
                    status("Total", "$19.95")
                    status("Payment", lab.checkout.state.rawValue)
                    Button("Tap Pay") { model.run(lab.tapPay) }
                        .disabled(lab.checkout.state == .pending)
                    Button("Confirm payment") { model.run(lab.confirmPayment) }
                        .disabled(lab.checkout.state != .pending)
                    Button("Cancel payment", role: .destructive) { model.run(lab.cancelPayment) }
                        .disabled(lab.checkout.state != .pending)
                }
                Section("SDK calls recorded") {
                    provider("AppsFlyer", lab.appsFlyer)
                    provider("Adjust", lab.adjust)
                    provider("Branch", lab.branch)
                    provider("Singular", lab.singular)
                }
                Section("Event log") {
                    ForEach(lab.history.indices, id: \.self) { index in
                        Text(lab.history[index])
                    }
                }
            }
            .navigationTitle("MMP SDK Lab")
            .toolbar {
                Button("Reset") { model.run(lab.reset) }
            }
        }
    }

    private var consentStatus: String {
        if lab.analytics.consentGranted { return "Granted" }
        return lab.consentDenied ? "Denied" : "Pending"
    }

    private func status(_ label: String, _ value: String) -> some View {
        LabeledContent(label, value: value)
    }

    private func provider(_ name: String, _ state: ProviderSummary) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(name).font(.headline)
            Text("\(state.sessions) session starts · \(state.purchases.count) purchase calls")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }
}
