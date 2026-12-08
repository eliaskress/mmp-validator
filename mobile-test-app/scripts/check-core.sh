#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
build="$(mktemp -d)"
trap 'rm -rf "$build"' EXIT
cd "$(pwd -P)"
for module in AppsFlyerLib AdjustSdk BranchSDK Singular; do
  swiftc -module-cache-path "$build/cache" -emit-module -emit-library -static \
    -module-name "$module" -o "$build/lib$module.a" "Doubles/$module/$module.swift"
done
swiftc -module-cache-path "$build/cache" -emit-module -emit-library -static \
  -module-name LabIntegration -I "$build" -o "$build/libLabIntegration.a" Integration/*.swift
swiftc -module-cache-path "$build/cache" -I "$build" -parse-as-library -typecheck App/MMPSDKLabApp.swift
cat > "$build/main.swift" <<'SWIFT'
try LabScenarios.readinessBeforeConsent()
try LabScenarios.consentBeforeReadiness()
try LabScenarios.purchaseJourney()
try LabScenarios.pendingConsentAndReset()
print("Passed all four mobile app scenarios.")
SWIFT
swiftc -module-cache-path "$build/cache" -I "$build" -L "$build" \
  -lLabIntegration -lAppsFlyerLib -lAdjustSdk -lBranchSDK -lSingular -o "$build/check" Tests/LabScenarios.swift "$build/main.swift"
"$build/check"
