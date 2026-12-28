import AppKit
import Network
import dnssd

// This app only supplies the Mac's missing discovery record. Home speaks HAP
// directly to the existing paired bridge. No listener, forwarding or Home data.
struct Bridge: Decodable {
    let name: String
    let address: String
    let host: String
    let port: UInt16
    let properties: [String: String]

    static func load() throws -> Bridge {
        guard let file = Bundle.main.url(forResource: "bridge", withExtension: "json") else {
            throw CocoaError(.fileNoSuchFile)
        }
        let bridge = try JSONDecoder().decode(Bridge.self, from: Data(contentsOf: file))
        let bytes = IPv4Address(bridge.address).map { Array($0.rawValue) } ?? []
        guard bytes.count == 4, bytes[0] == 10 || bytes[0...1] == [192, 168]
                || (bytes[0] == 172 && (16...31).contains(bytes[1])),
              bridge.port > 1023, (1...63).contains(bridge.name.utf8.count),
              bridge.host.range(of: #"^[a-zA-Z0-9-]{1,63}\.local\.$"#, options: .regularExpression) != nil,
              bridge.properties["sf"] == "0", bridge.properties["ci"] == "2",
              bridge.properties["id"] != nil, bridge.txt != nil else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return bridge
    }

    var txt: Data? {
        var packet = Data()
        for key in properties.keys.sorted() {
            let field = Data("\(key)=\(properties[key]!)".utf8)
            guard field.count < 256 else { return nil }
            packet.append(UInt8(field.count))
            packet.append(field)
        }
        return packet.count <= 1300 ? packet : nil
    }

    // Authenticate this LAN with Nur's existing public CA. No password, API
    // token or trust-store change. Do not follow a redirect off this address.
    func onHomeNetwork() -> Bool {
        let task = Process()
        let ca = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".config/nur/nur-local-ca.crt")
        task.executableURL = URL(fileURLWithPath: "/usr/bin/curl")
        task.arguments = ["-q", "--silent", "--fail", "--max-time", "4", "--head",
                          "--noproxy", "*", "--cacert", ca.path, "https://\(address)/nur"]
        task.standardOutput = FileHandle.nullDevice
        task.standardError = FileHandle.nullDevice
        do { try task.run() } catch { return false }
        task.waitUntilExit()
        return task.terminationStatus == 0
    }
}

final class HomeLink: NSObject, NSApplicationDelegate {
    private let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    private let label = NSMenuItem(title: "Checking Nur…", action: nil, keyEquivalent: "")
    private let path = NWPathMonitor()
    private var bridge: Bridge?
    private var epoch = 0
    private var addressRef: DNSServiceRef?
    private var serviceRef: DNSServiceRef?
    private var replies = Set<DNSServiceRef>()

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        menu.addItem(label)
        menu.addItem(.separator())
        menu.addItem(withTitle: "Open Apple Home", action: #selector(openHome), keyEquivalent: "o").target = self
        menu.addItem(withTitle: "Check Connection", action: #selector(check), keyEquivalent: "r").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit Nur Home Link", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        status.menu = menu
        show("Checking Nur…")
        guard let config = try? Bridge.load() else { show("Check the bridge configuration"); return }
        bridge = config
        path.pathUpdateHandler = { [weak self] _ in self?.check() }
        path.start(queue: .main)
        NSWorkspace.shared.notificationCenter.addObserver(
            self, selector: #selector(check), name: NSWorkspace.didWakeNotification, object: nil)
    }

    private func show(_ message: String, ready: Bool = false) {
        label.title = message
        status.button?.toolTip = "Nur Home Link · " + message
        status.button?.image = NSImage(systemSymbolName: ready ? "house.fill" : "house",
                                       accessibilityDescription: "Nur Home Link")
    }

    @objc private func openHome() {
        if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.Home") {
            NSWorkspace.shared.openApplication(at: url, configuration: .init())
        }
    }

    @objc private func check() {
        guard let bridge else { return }
        epoch += 1
        let attempt = epoch
        stop()
        show("Checking Nur…")
        DispatchQueue.global(qos: .utility).async { [weak self] in
            let verified = bridge.onHomeNetwork()
            DispatchQueue.main.async {
                guard let self, self.epoch == attempt else { return }
                guard verified else { self.show("Waiting for home Wi-Fi"); return }
                if !self.register(bridge) { self.fail() }
            }
        }
    }

    private func register(_ bridge: Bridge) -> Bool {
        let local = UInt32(kDNSServiceInterfaceIndexLocalOnly)
        let context = Unmanaged.passUnretained(self).toOpaque()
        guard let ip = IPv4Address(bridge.address), let txt = bridge.txt,
              DNSServiceCreateConnection(&addressRef) == 0, let addressRef else { return false }
        var record: DNSRecordRef?
        let added = ip.rawValue.withUnsafeBytes { raw in
            DNSServiceRegisterRecord(addressRef, &record, UInt32(kDNSServiceFlagsUnique),
                local, bridge.host, UInt16(kDNSServiceType_A), UInt16(kDNSServiceClass_IN),
                4, raw.baseAddress, 240, { ref, _, _, error, context in
                    guard let context, let ref else { return }
                    Unmanaged<HomeLink>.fromOpaque(context).takeUnretainedValue().reply(ref, error)
                }, context)
        }
        guard added == 0, DNSServiceSetDispatchQueue(addressRef, .main) == 0 else { return false }
        let created = txt.withUnsafeBytes { raw in
            DNSServiceRegister(&serviceRef, UInt32(kDNSServiceFlagsNoAutoRename), local,
                bridge.name, "_hap._tcp", "local.", bridge.host, bridge.port.bigEndian,
                UInt16(txt.count), raw.baseAddress, { ref, _, error, _, _, _, context in
                    guard let context, let ref else { return }
                    Unmanaged<HomeLink>.fromOpaque(context).takeUnretainedValue().reply(ref, error)
                }, context)
        }
        guard created == 0, let serviceRef else { return false }
        return DNSServiceSetDispatchQueue(serviceRef, .main) == 0
    }

    private func reply(_ ref: DNSServiceRef, _ error: DNSServiceErrorType) {
        guard ref == serviceRef || ref == addressRef else { return }
        guard error == 0 else { fail(); return }
        replies.insert(ref)
        if replies.count == 2 { show("Main Room available on this Mac", ready: true) }
    }

    private func fail() {
        stop()
        show("Unable to register Main Room")
    }

    private func stop() {
        if let serviceRef { DNSServiceRefDeallocate(serviceRef) }
        if let addressRef { DNSServiceRefDeallocate(addressRef) }
        serviceRef = nil
        addressRef = nil
        replies.removeAll()
    }

    func applicationWillTerminate(_ notification: Notification) {
        path.cancel()
        stop()
    }
}

let app = NSApplication.shared
let delegate = HomeLink()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
