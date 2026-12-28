import Foundation
import Observation
import Network

@MainActor @Observable
final class ConnectionMonitor {
    private(set) var revision = 0
    private(set) var available = false
    @ObservationIgnored private var pendingRoute: Task<Void, Never>?
    private let monitor = NWPathMonitor()
    init() {
        monitor.pathUpdateHandler = { [weak self] path in
            let connected = path.status == .satisfied
            Task { @MainActor [weak self] in
                guard let self else { return }
                // Even two Wi-Fi paths may represent different networks/routes.
                self.pendingRoute?.cancel()
                self.available = connected
                guard connected else { return }
                // A VPN handoff can publish several paths in rapid succession.
                self.pendingRoute = Task { @MainActor [weak self] in
                    do { try await Task.sleep(for: .milliseconds(350)) }
                    catch { return }
                    guard let self, self.available, !Task.isCancelled else { return }
                    self.revision += 1
                }
            }
        }
        monitor.start(queue: DispatchQueue(label: "Homestead.network"))
    }
    deinit { monitor.cancel() }
}
