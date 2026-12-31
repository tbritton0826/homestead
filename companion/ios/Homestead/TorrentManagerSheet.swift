import SwiftUI

private struct TorrentJob: Decodable, Identifiable {
    let id, title, release, status: String
    let progress: Int?
    let count: Int
    let searchable: Bool
}
private struct TorrentChoice: Decodable, Identifiable {
    let id, title, indexer: String
    let seeders: Int?
    let size: Int64?
}
private struct TorrentReply: Decodable {
    let ok: Bool
    let jobs: [TorrentJob]?
    let releases: [TorrentChoice]?
    let message: String?
}
private struct TorrentAction: Encodable {
    let action, library: String
    let id, choice: String?
    let confirmed: Bool
}

struct TorrentManagerSheet: View {
    let client: HomesteadClient
    @Environment(\.dismiss) private var dismiss
    @State private var library = "movies"
    @State private var jobs = [TorrentJob]()
    @State private var choices = [TorrentChoice]()
    @State private var selected: TorrentJob?
    @State private var pending: TorrentJob?
    @State private var replacement: TorrentChoice?
    @State private var busy = false
    @State private var message = ""

    var body: some View {
        NavigationStack {
            List {
                Picker("Library", selection: $library) {
                    Text("Movies").tag("movies")
                    Text("TV shows").tag("tv")
                }.pickerStyle(.segmented)
                if busy { ProgressView("Checking download service…") }
                else if let pending {
                    confirmation(pending)
                } else if let selected {
                    Button("Back to transfers") { self.selected = nil }
                    Section(selected.title) {
                        if choices.isEmpty { Text("No eligible replacements. Your download is unchanged.") }
                        ForEach(choices) { choice in
                            Button {
                                self.pending = selected
                                replacement = choice
                            } label: {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(choice.title).font(.subheadline.weight(.medium))
                                    Text(details(choice)).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                } else {
                    if !message.isEmpty { Text(message) }
                    if jobs.isEmpty && message.isEmpty { Text("No active torrents in this queue.") }
                    ForEach(jobs) { job in
                        Section(job.title) {
                            Text(job.release).font(.subheadline)
                            HStack {
                                Text(job.status.capitalized)
                                if let percent = job.progress { Text("\(percent)%") }
                                if library == "tv" { Text("\(job.count) episode(s)") }
                            }.font(.caption)
                            if job.searchable {
                                Button("Choose another torrent") { Task { await run("search", job) } }
                            }
                            Button("Cancel download", role: .destructive) { pending = job; replacement = nil }
                        }
                    }
                }
            }
            .disabled(busy)
            .navigationTitle("Manage torrents").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .primaryAction) { Button("Refresh") { Task { await run("queue") } }.disabled(busy) }
            }
             .task(id: library) {
                await run("queue")
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(3)) } catch { return }
                    guard !busy, pending == nil, selected == nil else { continue }
                    let query = TorrentAction(action: "queue", library: library, id: nil, choice: nil, confirmed: false)
                    if let reply: TorrentReply = try? await client.request("api/requests/torrents", method: "POST", body: JSONEncoder().encode(query), timeout: 8),
                       reply.ok, !Task.isCancelled, !busy, pending == nil, selected == nil {
                        jobs = reply.jobs ?? []
                    }
                }
            }
        }.interactiveDismissDisabled(busy)
    }

    private func details(_ choice: TorrentChoice) -> String {
        let seeds = choice.seeders.map { String($0) } ?? "Unknown"
        let size = choice.size.map { ByteCountFormatter.string(fromByteCount: $0, countStyle: .file) } ?? "Size unknown"
        return "\(seeds) seeds · \(size) · \(choice.indexer)"
    }

    @ViewBuilder private func confirmation(_ job: TorrentJob) -> some View {
        Section(replacement == nil ? "Cancel download?" : "Switch torrent?") {
            Text(job.release)
            if let replacement {
                Text("Start this replacement before stopping the previous transfer.")
                Text(replacement.title).bold()
            } else {
                Text(library == "tv" ? "Stop this torrent and disable monitoring for \(job.count) linked episode(s)." : "Stop this torrent and disable monitoring for this movie.")
            }
            Text("Partial files may be deleted. Imported media and Seerr request history stay in place.").font(.footnote)
            Button("Keep current") { pending = nil }
            Button(replacement == nil ? "Cancel download" : "Switch torrent", role: .destructive) {
                Task { await run(replacement == nil ? "cancel" : "switch", job, replacement) }
            }
        }
    }

    @MainActor private func run(_ action: String, _ job: TorrentJob? = nil, _ choice: TorrentChoice? = nil) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        let request = TorrentAction(action: action, library: library, id: job?.id, choice: choice?.id, confirmed: pending != nil)
        pending = nil; selected = nil; replacement = nil; choices = []; message = ""
        if action == "queue" { jobs = [] }
        do {
            let result: TorrentReply = try await client.request("api/requests/torrents", method: "POST",
                body: JSONEncoder().encode(request), timeout: 70)
            guard result.ok else { throw CompanionError.message(result.message ?? "Refresh the queue before retrying.") }
            switch action {
            case "queue": jobs = result.jobs ?? []
            case "search": selected = job; choices = result.releases ?? []
            default:
                jobs.removeAll { $0.id == job?.id }
                message = result.message ?? "Refresh the queue to verify."
            }
        } catch {
            message = error.localizedDescription + " Refresh before retrying."
            if action != "search" { jobs = [] }
        }
    }
}
