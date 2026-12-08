struct Checkout {
    func paymentConfirmed() {
        Analytics.trackPurchase()
    }

    func payTapped() {}
    func paymentCanceled() {}
}
