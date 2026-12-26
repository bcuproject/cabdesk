import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        DriverViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// While the driver is ON, sharing their location keeps this app running behind other apps, but iOS still puts the page inside it to sleep
/// after a few seconds, and it's the page that tells the office where they are and looks for jobs. So while the app is off the screen it keeps
/// the page busy: every 4 seconds it starts a piece of script that takes 5. When the driver is OFF nothing keeps the app running, so iOS stops
/// this too.
final class DriverViewController: CAPBridgeViewController {
    private var nudge: Timer?

    override func viewDidLoad() {
        super.viewDidLoad()
        let on = NotificationCenter.default
        on.addObserver(self, selector: #selector(away), name: UIApplication.didEnterBackgroundNotification, object: nil)
        on.addObserver(self, selector: #selector(back), name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    @objc private func away() {
        nudge?.invalidate()
        nudge = Timer.scheduledTimer(withTimeInterval: 4, repeats: true) { [weak self] _ in self?.keepAwake() }
        keepAwake()
    }

    @objc private func back() {
        nudge?.invalidate()
        nudge = nil
    }

    private func keepAwake() {
        webView?.callAsyncJavaScript("await new Promise((ok) => setTimeout(ok, 5000))", in: nil, in: .defaultClient) { _ in }
    }
}
