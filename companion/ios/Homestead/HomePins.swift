import SwiftUI

struct HomePin: Identifiable {
    let id, title, symbol: String
    var media: MediaCategory?
    var family: FamilySection?
    var inventory: InventorySection?
    var adult: AdultSection?
    var plugin: PluginLibrary?

    static let defaults = MediaCategory.allCases.map {
        HomePin(id: $0.id, title: $0.title, symbol: $0.symbol, media: $0)
    }
    static let tools = [
        HomePin(id: "watchlist", title: "Watchlist", symbol: "bookmark"),
        HomePin(id: "requests", title: "Requests", symbol: "arrow.down.circle"),
        HomePin(id: "collections", title: "Shared Collections", symbol: "rectangle.stack")
    ]
}

struct HomePins: View {
    let model: CompanionModel
    let design: HomeDesign
    let look: HomeLook?
    let open: (HomePin) -> Void
    @Environment(\.homesteadAppearance) private var appearance
    @State private var choices = HomePin.defaults + HomePin.tools
    @State private var editing = false
    @State private var warning: String?
    @State private var order = HomePin.defaults.map(\.id)
    @State private var retry = 0
    private var pinned: [HomePin] {
        order.compactMap { id in choices.first { $0.id == id && ($0.adult == nil || !model.adultPrivacy.hidden) } }
    }
    private var scope: String {
        model.pinsKey + String(model.adultPrivacy.hidden) + String(describing: model.adultPrivacy.hiddenPluginIDs?.sorted()) + String(retry)
    }

    var body: some View {
        VStack(spacing: 10) {
            HStack {
                Text("Your libraries").font(.headline)
                Spacer()
                Button { editing = true } label: {
                    Label("Edit pins", systemImage: "pin").font(.subheadline).frame(minHeight: 44)
                }
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: design.compactPins == true ? 52 : 110), spacing: CGFloat(design.spacing ?? 10))],
                      spacing: CGFloat(design.spacing ?? 10)) {
                ForEach(pinned) { pin in
                    tile(pin).buttonStyle(.plain).contextMenu {
                        Button("Unpin from Home", systemImage: "pin.slash") { save(order.filter { $0 != pin.id }) }
                    }
                }
            }
        }
        .task(id: scope) { await load() }
        .sheet(isPresented: $editing) { editor }
    }

    @ViewBuilder private func tile(_ pin: HomePin) -> some View {
        if pin.media != nil || pin.family != nil || pin.adult != nil {
            Button { open(pin) } label: { label(pin) }
        } else if let client = model.client {
            NavigationLink {
                if let section = pin.inventory { NativeInventoryPage(client: client, initialSection: section) }
                else if let plugin = pin.plugin { PluginLibraryView(plugin: plugin, client: client) }
                else if pin.id == "requests" { RequestQueuePage(client: client) }
                else if pin.id == "watchlist" { WatchlistPage(client: client, media: model.media) }
                else { SharedCollectionsView(client: client) }
            } label: { label(pin) }
        }
    }

    private func label(_ pin: HomePin) -> some View {
        let count = pin.media.flatMap { category -> Int? in
            guard model.mediaLoaded, design.libraryStats != false else { return nil }
            return model.media.filter { $0.category == category }.count
        }
        return HStack(spacing: 10) {
            Image(systemName: pin.symbol).font(.system(size: 22))
                .foregroundStyle(look?.color(\.accent) ?? appearance.color).frame(width: 28)
            if design.compactPins != true {
                VStack(alignment: .leading, spacing: 3) {
                    Text(pin.title).font(.subheadline.bold()).fixedSize(horizontal: false, vertical: true)
                    if pin.media != nil, design.libraryStats != false {
                        Text(count.map { String($0) } ?? "—")
                            .font(.caption).monospacedDigit().foregroundStyle(.secondary)
                    }
                }
            }
        }.frame(maxWidth: .infinity, minHeight: 44, alignment: design.compactPins == true ? .center : .leading)
            .padding(design.compactPins == true ? 4 : 10).modifier(HomeSurface(look: look))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(pin.title)
            .accessibilityValue(count.map { String($0) } ?? "")
    }

    private var editor: some View {
        NavigationStack {
            List {
                if let warning {
                    Text(warning).font(.footnote)
                    Button("Retry") { retry += 1 }
                }
                Section("Pinned on this device") {
                    ForEach(pinned) { pin in
                        Button { save(order.filter { $0 != pin.id }) } label: {
                            HStack { Image(systemName: "minus.circle.fill").foregroundStyle(.red); Label(pin.title, systemImage: pin.symbol) }
                        }.accessibilityLabel("Unpin " + pin.title)
                    }.onMove { from, to in
                        var visible = pinned.map(\.id)
                        visible.move(fromOffsets: from, toOffset: to)
                        var iterator = visible.makeIterator()
                        let ids = Set(visible)
                        save(order.map { ids.contains($0) ? (iterator.next() ?? $0) : $0 })
                    }
                }
                Section("Available libraries") {
                    ForEach(choices.filter { !order.contains($0.id) }) { pin in
                        Button { save(order + [pin.id]) } label: {
                            HStack { Image(systemName: "plus.circle.fill"); Label(pin.title, systemImage: pin.symbol) }
                        }.accessibilityLabel("Pin " + pin.title)
                    }
                }
                Button("Restore default pins") { save(HomePin.defaults.map(\.id)) }
            }.environment(\.editMode, .constant(.active))
                .navigationTitle("Home pins").navigationBarTitleDisplayMode(.inline)
                .toolbar { Button("Done") { editing = false } }.homesteadCanvas()
        }
    }

    private func save(_ ids: [String]) {
        order = ids
        UserDefaults.standard.set(ids, forKey: model.pinsKey)
    }

    private func load() async {
        order = UserDefaults.standard.stringArray(forKey: model.pinsKey) ?? HomePin.defaults.map(\.id)
        warning = nil
        guard let client = model.client else { return }
        do {
            async let userRead: IndexValue = client.request("api/auth/session")
            async let setupRead: IndexValue = client.request("api/setup-config")
            let (session, config) = try await (userRead, setupRead)
            try Task.checkCancellation()
            let user = session["user"]
            let permissions = Set(user?["allowedLibraries"]?.list.compactMap(\.text) ?? [])
            let full = session["authEnabled"]?.flag == false || user?["role"]?.text == "owner" || permissions.contains("*")
            var pins = HomePin.defaults.filter {
                let key = NativeSearchMapping.libraryPermission($0.id)
                return (full || permissions.contains(key)) && config["enabledLibraries"]?[key]?.flag != false
            } + HomePin.tools
            let symbols = ["family":"person.3", "family-home":"archivebox", "family-profiles":"house",
                           "family-tree":"tree", "pets":"pawprint", "calendar":"calendar", "recipes":"fork.knife"]
            for section in FamilyCatalog.allowed(session: session, config: config).compactMap(FamilySection.init(rawValue:)) {
                pins.append(HomePin(id: "family." + section.id, title: section.title, symbol: symbols[section.id] ?? "house", family: section))
            }
            if InventoryCatalog.visible(session: session, config: config) {
                for section in InventorySection.allCases {
                    let title = section == .all ? "Inventory" : (section == .tcg ? "TCG Inventory" : "Inventory · " + section.title)
                    pins.append(HomePin(id: "inventory." + section.id, title: title, symbol: section == .tcg ? "rectangle.stack" : "shippingbox", inventory: section))
                }
            }
            let sections = AdultAccess.sections(session: session, config: config)
            if !model.adultPrivacy.hidden {
                for section in sections {
                    pins.append(HomePin(id: "adult." + section.id, title: "Adult · " + section.title, symbol: "lock.shield", adult: section))
                }
            }
            choices = pins
            if config["subscription"]?["features"]?["plugins"]?.flag == true {
                let catalogue: IndexValue = try await client.request("api/plugins")
                try Task.checkCancellation()
                for plugin in PluginLibrary.catalogue(catalogue, hidden: false) {
                    guard full || permissions.contains(plugin.permission),
                          !PluginVisibility.concealed(plugin.id, adultHidden: model.adultPrivacy.hidden, selected: model.adultPrivacy.hiddenPluginIDs),
                          !["panty-archive","dominion"].contains(plugin.id) || !sections.isEmpty else { continue }
                    pins.append(HomePin(id: "plugin." + plugin.id, title: plugin.title, symbol: "puzzlepiece.extension", plugin: plugin))
                }
                choices = pins
            }
        } catch is CancellationError {} catch { warning = "Some libraries could not be checked." }
    }
}
