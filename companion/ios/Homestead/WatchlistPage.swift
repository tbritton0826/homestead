import SwiftUI

struct WatchlistPage: View {
    let client: HomesteadClient
    let media: [MediaItem]
    @State private var lists: [Shelf] = []
    @State private var error: String?
    @State private var loading = true

    private struct Shelf: Identifiable {
        let id, name: String
        let keys: [String]
    }

    private var lookup: [String: MediaItem] {
        var result = [String: MediaItem]()
        for item in media {
            for alias in item.identities + [item.title] {
                result[item.category.rawValue + ":" + alias.lowercased()] = item
            }
        }
        for item in media { result[item.id.lowercased()] = item }
        return result
    }

    var body: some View {
        let items = lookup
        List {
            if loading && lists.isEmpty { ProgressView("Loading watchlist…") }
            if let error {
                Text(error).foregroundStyle(.orange)
                Button("Retry") { Task { await load() } }
            }
            ForEach(lists) { shelf in
                Section(shelf.name) {
                    if shelf.keys.isEmpty { Text("No saved titles yet.").foregroundStyle(.secondary) }
                    ForEach(shelf.keys, id: \.self) { key in
                        if let item = items[key] {
                            NavigationLink {
                                MediaDetails(item: item, client: client)
                            } label: {
                                HStack(spacing: 14) {
                                    NativeArtwork(path: item.poster, client: client, symbol: item.category.symbol)
                                        .frame(width: 48, height: 68).clipShape(RoundedRectangle(cornerRadius: 8))
                                    VStack(alignment: .leading, spacing: 5) {
                                        Text(item.title).font(.headline)
                                        Text([item.category.title, item.year].filter { !$0.isEmpty }.joined(separator: " · "))
                                            .font(.caption).foregroundStyle(.secondary)
                                    }
                                }
                            }
                        } else {
                            Label("Unavailable in your current libraries", systemImage: "film")
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
        .navigationTitle("Watchlist").navigationBarTitleDisplayMode(.inline)
        .homesteadCanvas().task { await load() }.refreshable { await load() }
    }

    private func load() async {
        loading = true; error = nil
        defer { loading = false }
        do {
            async let first: IndexValue = client.request("api/watchlist")
            async let second: IndexValue = client.request("api/watchlists/named")
            let (saved, named) = try await (first, second)
            try Task.checkCancellation()
            let rows = named["watchlists"]?.list ?? []
            let primary = rows.first { $0["id"]?.text == "my-watchlist" }
            let items = lookup
            func key(_ library: String, _ id: String?) -> String? {
                var type = library.lowercased()
                if ["tvshows", "show", "shows", "series"].contains(type) { type = "tv" }
                if type == "movie" { type = "movies" }
                guard MediaCategory(rawValue: type) != nil, let value = id?.lowercased() else { return nil }
                return value.hasPrefix(type + ":") ? value : type + ":" + value
            }
            func shelf(_ row: IndexValue?, legacy: [String] = []) -> Shelf {
                let entries = row?["items"]?.list ?? []
                let keys = entries.compactMap { entry -> String? in
                    let library = entry["library"]?.text ?? entry["type"]?.text ?? entry["mediaType"]?.text ?? "movies"
                    let candidates = ["sourceId", "id", "localId", "title", "name"].compactMap { key(library, entry[$0]?.text) }
                    return candidates.first { items[$0] != nil } ?? candidates.first
                }
                var seen = Set<String>()
                let selected = legacy.isEmpty ? keys : legacy
                let unique = selected.filter { seen.insert(items[$0]?.id ?? $0).inserted }
                return Shelf(id: row?["id"]?.text ?? "my-watchlist", name: row?["name"]?.text ?? "My Watchlist", keys: unique)
            }
            let legacy = MediaCategory.allCases.flatMap { category in
                (saved[category.rawValue]?.list ?? []).compactMap { key(category.rawValue, $0.text ?? $0["id"]?.text) }
            }
            lists = [shelf(primary, legacy: legacy)] + rows.filter { ($0["id"]?.text ?? "my-watchlist") != "my-watchlist" }.map { shelf($0) }
        } catch is CancellationError {} catch { self.error = error.localizedDescription }
    }
}
