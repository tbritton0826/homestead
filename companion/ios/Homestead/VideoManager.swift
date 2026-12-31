import SwiftUI

struct VideoManagerButton: View {
    let model: CompanionModel
    let client: HomesteadClient
    let library: String
    var bin = false
    var key: String? = nil
    var compact = false
    @State private var open = false
    var body: some View {
        Button { open = true } label: {
            let label = Label(bin ? "Recycle bin & hidden files" : "Manage media", systemImage: bin ? "trash" : "checklist")
            if compact { label.labelStyle(.iconOnly) } else { label }
        }.sheet(isPresented: $open) {
            VideoManager(model: model, client: client, library: library, bin: bin, focus: key)
        }
    }
}

private struct ManagedVideo: Decodable, Identifiable {
    let id, key, name, title: String
    let size: Int64
    let season: Int
    let state, date: String?
}

private struct VideoReply: Decodable {
    let ok: Bool
    let items: [ManagedVideo]?
    let days: Int?
    let message: String?
}

private struct VideoChange: Encodable {
    let library, action: String
    let bin, confirmed, removeProvider, clearHistory: Bool
    let days: Int
    let ids: [String]
}

private struct VideoManager: View {
    let model: CompanionModel
    let client: HomesteadClient
    @State var library: String
    @State var bin: Bool
    @State var focus: String?
    @Environment(\.dismiss) private var dismiss
    @State private var rows: [ManagedVideo] = []
    @State private var picked: Set<String> = []
    @State private var days = 0
    @State private var search = ""
    @State private var action = ""
    @State private var message = ""
    @State private var busy = false
    @State private var removeProvider = false
    @State private var clearHistory = false

    private var selected: [ManagedVideo] { rows.filter { picked.contains($0.id) } }
    private var whole: Bool {
        guard let key = selected.first?.key else { return false }
        return Set(rows.filter { $0.key == key }.map(\.id)) == picked
    }
    private var labels: [String:String] {
        ["hide":"Remove from library","trash":"Move to recycle bin","restore":"Restore",
         "delete":"Delete permanently","purge":"Delete permanently","retention":"Save retention"]
    }
    private func toggle(_ files: [ManagedVideo]) {
        let ids = Set(files.map(\.id))
        if ids.isSubset(of: picked) { picked.subtract(ids) } else { picked.formUnion(ids) }
    }

    var body: some View {
        NavigationStack {
            List {
                if !message.isEmpty { Text(message).font(.callout) }
                if busy { ProgressView("Updating media…") }
                else if !action.isEmpty { confirmation }
                else { controls; titles }
            }
            .navigationTitle(bin ? "Recycle bin & hidden" : "Manage media")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() }.disabled(busy) }
            .task { await load() }
        }.interactiveDismissDisabled(busy)
    }

    @ViewBuilder private var controls: some View {
        Section {
            Picker("Library", selection: $library) {
                Text("Movies").tag("movies")
                Text("TV shows").tag("tv")
            }.pickerStyle(.segmented).onChange(of: library) { _, _ in
                focus = nil
                Task { await load() }
            }
            Button(bin ? "Show library" : "Recycle bin & hidden files") {
                bin.toggle(); focus = nil
                Task { await load() }
            }
            if bin {
                Picker("Auto-delete recycled files", selection: $days) {
                    ForEach([0,7,30,60,90], id: \.self) { n in Text(n == 0 ? "Never" : "\(n) days").tag(n) }
                }
                Button("Save retention") { action = "retention" }
            }
            if focus != nil { Button("All titles") { focus = nil } }
            TextField("Filter titles", text: $search)
        }
        if !picked.isEmpty {
            Section("\(picked.count) files selected") {
                Button("Clear selection") { picked.removeAll() }
                ForEach(bin ? ["restore","purge"] : ["hide","trash","delete"], id: \.self) { value in
                    Button(labels[value] ?? value) { action = value }
                        .disabled(value == "purge" && selected.contains { $0.state != "trash" })
                }
            }
        }
    }

    @ViewBuilder private var titles: some View {
        let groups = Dictionary(grouping: rows, by: \.key)
        let keys = groups.keys.filter { key in
            (focus == nil || focus == key) && (search.isEmpty || groups[key]?.first?.title.localizedCaseInsensitiveContains(search) == true)
        }.sorted()
        if keys.isEmpty { Text("No matching files.") }
        ForEach(keys, id: \.self) { key in
            if let files = groups[key], let first = files.first {
                DisclosureGroup(first.title + " · \(files.count)") {
                    Button(files.allSatisfy { picked.contains($0.id) } ? "Deselect title" : "Select entire title") { toggle(files) }
                    let seasons = Dictionary(grouping: files, by: \.season)
                    ForEach(seasons.keys.sorted(), id: \.self) { season in
                        let entries = seasons[season] ?? []
                        if season >= 0 { Button("Toggle season \(season)") { toggle(entries) } }
                        ForEach(entries) { row in
                            Button { toggle([row]) } label: {
                                VStack(alignment: .leading) {
                                    Label(row.name, systemImage: picked.contains(row.id) ? "checkmark.circle.fill" : "circle")
                                    Text(ByteCountFormatter.string(fromByteCount: row.size, countStyle: .file) + " " + (row.state ?? ""))
                                        .font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }.buttonStyle(.borderless)
            }
        }
    }

    @ViewBuilder private var confirmation: some View {
        Section(labels[action] ?? action) {
            if action == "retention" {
                Text(days == 0 ? "Keep recycled files until manually deleted." : "Permanently delete recycled files older than \(days) days, including existing files in both libraries.")
            } else {
                Text("\(picked.count) video files")
                if action == "delete" || action == "purge" { Text("This cannot be undone.").foregroundStyle(.red) }
                if action == "hide" { Text("Files stay on disk and remain hidden during scans.") }
                if !bin { Text("Artwork and subtitles stay in place. Monitored files may download again.") }
                if !bin && whole {
                    Toggle(library == "tv" ? "Remove series from Sonarr" : "Remove movie from Radarr", isOn: $removeProvider)
                    Toggle("Clear my local request using provider match", isOn: $clearHistory)
                    Text("Restoring files cannot undo these changes. Seerr history stays separate.").font(.caption)
                }
            }
            Button("Cancel") { reset() }
            Button("Confirm " + (labels[action] ?? action), role: .destructive) { Task { await load(action) } }
        }
        if action != "retention" { ForEach(selected) { file in Text(file.name) } }
    }

    private func reset() {
        action = ""; removeProvider = false; clearHistory = false
    }
    @MainActor private func load(_ operation: String = "list") async {
        guard !busy else { return }
        busy = true; message = ""
        defer { busy = false; reset() }
        do {
            if operation != "list" {
                let result = try await send(operation)
                message = result.message ?? ""
                if operation != "retention" {
                    focus = nil
                    await model.refreshMedia(force: true)
                }
            }
            picked.removeAll(); rows = []; search = ""
            let reply = try await send("list")
            rows = reply.items ?? []; days = reply.days ?? 0
        } catch { message = error.localizedDescription }
    }
    @MainActor private func send(_ op: String) async throws -> VideoReply {
        let body = VideoChange(library: library, action: op, bin: bin, confirmed: op != "list",
                               removeProvider: removeProvider, clearHistory: clearHistory, days: days, ids: Array(picked))
        let reply: VideoReply = try await client.request("api/media-management", method: "POST",
            body: JSONEncoder().encode(body), timeout: 120)
        guard reply.ok else { throw CompanionError.message(reply.message ?? "Unable to update files.") }
        return reply
    }
}
