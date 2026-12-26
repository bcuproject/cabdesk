import CoreLocation
import XCTest

/// Opens the app on a simulated iPhone, against test/server.mjs, and does what a driver would: signs in with their link, allows
/// location and alerts, goes to another app, and is told about a job there.
final class DriverAppTests: XCTestCase {
    private struct Said: Decodable { let at: Double; let action: String?; let k: String?; let lat: Double?; let lng: Double? }
    private let server = "http://localhost:8787"
    private let phone = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() { continueAfterFailure = false }

    func testAJobReachesADriverInAnotherApp() throws {
        XCUIDevice.shared.location = XCUILocation(location: CLLocation(latitude: 51.5154, longitude: -0.1755))
        let app = XCUIApplication()
        app.launch()
        sees("Sign in with your TaxiCode", in: app, 90)
        shot("1-sign-in")

        app.open(try XCTUnwrap(URL(string: "taxidesk://driver?k=test-driver-key-0001")))
        try until("signed in with the link", 60) { try said().contains { $0.action == "home" && $0.k == "test-driver-key-0001" } }
        allow()
        try until("the office is told where they are", 90) { allow(); return try said().contains { $0.action == "location" && near($0, 51.5154) } }
        shot("2-signed-in")

        // In another app, and moving: the office still sees where they are
        XCUIApplication(bundleIdentifier: "com.apple.Maps").launch()
        allow()
        let left = Date().timeIntervalSince1970 * 1000
        XCUIDevice.shared.location = XCUILocation(location: CLLocation(latitude: 51.5254, longitude: -0.1655))
        try until("the new place is sent from behind another app", 150) { try said().contains { $0.at > left && $0.action == "location" && near($0, 51.5254) } }
        // Long enough for iOS to have paused an app it wasn't keeping going
        try until("still looking for jobs 3 minutes later", 260) { try said().contains { $0.at > left + 180_000 && $0.action == "home" } }

        _ = try ask("/test/offer")
        let note = sees("New job offer", in: phone, 60)
        shot("3-job-over-another-app")
        note.tap()
        XCTAssert(app.wait(for: .runningForeground, timeout: 20), "tapping it opens the app")
        sees("Praed Street", in: app, 20)
        shot("4-the-job")
    }

    /// Waits for words anywhere in that app. When they never come, the log says what was on screen instead.
    @discardableResult private func sees(_ words: String, in where_: XCUIApplication, _ seconds: Double) -> XCUIElement {
        let it = where_.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
        if !it.waitForExistence(timeout: seconds) {
            shot("failed")
            print(where_.debugDescription)
            XCTFail("never on screen: \(words)")
        }
        return it
    }

    /// Says yes to whatever iOS asks (alerts, location)
    private func allow() {
        for _ in 0..<4 {
            let yes = phone.alerts.buttons.matching(NSPredicate(format: "label IN {'Allow', 'Allow While Using App', 'Change to Always Allow', 'OK'}")).firstMatch
            guard yes.waitForExistence(timeout: 4) else { return }
            shot("asked")
            yes.tap()
        }
    }

    private func near(_ s: Said, _ lat: Double) -> Bool { abs((s.lat ?? 0) - lat) < 0.002 }
    private func said() throws -> [Said] { try JSONDecoder().decode([Said].self, from: ask("/test/log")) }

    private func ask(_ path: String) throws -> Data {
        let done = expectation(description: path)
        var got: Result<Data, Error> = .success(Data())
        URLSession.shared.dataTask(with: URL(string: server + path)!) { data, _, error in
            got = error.map { .failure($0) } ?? .success(data ?? Data())
            done.fulfill()
        }.resume()
        wait(for: [done], timeout: 15)
        return try got.get()
    }

    private func until(_ what: String, _ seconds: Double, _ ok: () throws -> Bool) throws {
        let end = Date() + seconds
        while Date() < end {
            if try ok() { return }
            RunLoop.current.run(until: Date() + 2)
        }
        shot("failed")
        XCTFail("never happened: \(what)")
    }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }
}
