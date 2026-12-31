import SwiftUI
import Observation
import Combine

enum FamilySection: String, CaseIterable, Identifiable {
    case home = "family"
    case archive = "family-home"
    case households = "family-profiles"
    case tree = "family-tree"
    case pets, calendar, recipes

    var id: String { rawValue }
    var title: String {
        switch self {
        case .home: return "Family Home"
        case .archive: return "Archive"
        case .households: return "Households"
        case .tree: return "Family Tree"
        case .pets: return "Pets"
        case .calendar: return "Calendar"
        case .recipes: return "Recipes"
        }
    }
}

struct FamilyLibraryView: View {
    @Bindable var model: CompanionModel
    @Binding var section: FamilySection
    @State private var allowed: [FamilySection] = []
    @State private var ready = false
    @State private var accessAttempt = UUID()
    @State private var retriedAccess = false
    @State private var error: String?
    @State private var accountID = ""
    var body: some View {
        VStack(spacing: 0) {
            CompactLibraryHeader(title: "Family", symbol: "person.3") {
                if allowed.contains(section) {
                    Picker("Family library", selection: $section) {
                        ForEach(allowed) { Text($0.title).tag($0) }
                    }.pickerStyle(.menu)
                }
            }
            if !ready {
                ProgressView("Checking Family access…").padding()
                Spacer()
            }
            else if let error {
                ContentUnavailableView {
                    Label("Family couldn’t connect", systemImage: "wifi.exclamationmark")
                } description: { Text(error) } actions: {
                    if model.connectionError == nil {
                        Button("Retry") { retriedAccess = false; accessAttempt = UUID() }.buttonStyle(.bordered)
                    }
                }
            } else if !allowed.contains(section) {
                ContentUnavailableView("Family unavailable", systemImage: "lock", description: Text("No Family libraries are enabled for this account."))
            } else if section == .recipes {
                RecipeLibraryView(model: model)
            } else if section == .pets, let client = model.client {
                NativePetsPage(client: client)
            } else if let client = model.client {
                NativeFamilyPage(section: section, allowed: allowed, client: client, accountID: accountID, navigate: { section = $0 }).id(section)
            }
        }.background { HomesteadBackdrop() }
        .task(id: accessAttempt) { await authorize(accessAttempt) }
        .task(id: accessAttempt) {
            let current = accessAttempt
            do { try await Task.sleep(for: .seconds(15)) } catch { return }
            guard current == accessAttempt, !ready else { return }
            error = "The server is taking too long to verify your access."
            ready = true
        }
        .onReceive(NotificationCenter.default.publisher(for: .homesteadConnectionRecovered)) { notification in
            guard let sender = notification.object as? HomesteadClient, sender === model.client else { return }
            guard !ready || error != nil else { return }
            guard !retriedAccess || notification.userInfo?["hadWarning"] as? Bool == true else { return }
            retriedAccess = true
            accessAttempt = UUID()
        }
    }
    private func authorize(_ attempt: UUID) async {
        ready = false; error = nil; allowed = []
        defer { if attempt == accessAttempt && !Task.isCancelled { ready = true } }
        guard let client = model.client, !client.isClosed else {
            error = "Reconnect to your server to check access."; return
        }
        do {
            async let sessionRead: IndexValue = client.request("api/auth/session", timeout: 6)
            async let configRead: IndexValue = client.request("api/setup-config", timeout: 6)
            let (session, config) = try await (sessionRead, configRead)
            guard attempt == accessAttempt, !Task.isCancelled, client === model.client, !client.isClosed else { return }
            let sections = FamilyCatalog.allowed(session: session, config: config).compactMap(FamilySection.init(rawValue:))
            accountID = session["user"]?["id"]?.text ?? "local-owner"
            if !sections.contains(section), let first = sections.first { section = first }
            error = nil; retriedAccess = false
            allowed = sections
        } catch {
            if attempt == accessAttempt && !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}

private struct NativeFamilyPage: View {
    let section: FamilySection
    let allowed: [FamilySection]
    let client: HomesteadClient
    let accountID: String
    let navigate: (FamilySection) -> Void
    @State private var index: IndexValue = .object([:])
    @State private var events: [FamilyCalendarEvent] = []
    @State private var reading = Set<String>()
    @State private var failures: [String: String] = [:]
    @State private var attempt = UUID()
    @State private var forceRead = false
    @State private var retriedRead = false
    private var busy: Bool { !reading.isEmpty || !failures.isEmpty }
    @State private var tab = "Overview"
    @State private var viewing: ProfileMediaFile?
    @State private var document: ProfileMediaFile?
    @State private var editingEvent: FamilyCalendarEvent?
    @State private var addingEvent = false
    @State private var calendarDate = Date()
    @State private var calendarMode = "Agenda"
    @State private var showTools = false
    @State private var hiddenSources = Set<String>()
    private var calendarPreferencesKey: String { AppearancePreferences.storageKey(server: client.baseURL.absoluteString, user: accountID) + ".calendar.sources" }
    private var archive: [FamilyRecord] { FamilyCatalog.records(index, library: "family") }
    private var pets: [FamilyRecord] { FamilyCatalog.records(index, library: "pets") }
    @State private var peopleOverride: IndexValue?
    private var people: [FamilyRecord] {
        var seen = Set<String>()
        let source = peopleOverride.map { IndexValue.object(["people": $0]) } ?? index
        return (FamilyCatalog.records(source, library: "people") + FamilyCatalog.records(index, library: "familyProfiles")).filter { seen.insert($0.id).inserted }
    }
    private var files: [ProfileMediaFile] { archive.flatMap(\.files) }
    private var tabs: [String] {
        switch section {
        case .archive: return ["Overview", "Photos", "Albums", "Videos", "Timeline", "Documents", "Tagged People"]
        case .households: return ["Home", "Connected Households", "Shared Calendar", "Invites", "Shared Libraries"]
        default: return []
        }
    }
    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 18) {
                    if !reading.isEmpty {
                        ProgressView("Loading " + reading.sorted().joined(separator: ", ") + "…")
                            .font(.footnote).controlSize(.small)
                    }
                    if !failures.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(failures.keys.sorted(), id: \.self) { key in
                                Text(key + " · " + (failures[key] ?? "")).font(.footnote)
                            }
                            Button("Retry Family") { restart() }.buttonStyle(.bordered)
                        }.padding().homesteadPanel(radius: 14)
                    }
                    if !tabs.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack {
                                ForEach(tabs, id: \.self) { label in
                                    Button { tab = label } label: { Text(label).homesteadLibraryPill(selected: tab == label) }.buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    switch section {
                    case .home: home
                    case .archive: archiveContent
                    case .pets: records(pets, symbol: "pawprint")
                    case .tree: familyTree
                    case .households: households
                    case .calendar: calendar
                    case .recipes: EmptyView()
                    }
                }.padding().frame(maxWidth: 1000, alignment: .leading).frame(maxWidth: .infinity)
            }.homesteadCanvas().toolbar(.hidden, for: .navigationBar)
                .refreshable { restart(force: true) }.task {
                    if let first = tabs.first { tab = first }
                    hiddenSources = Set(UserDefaults.standard.stringArray(forKey: calendarPreferencesKey) ?? [])
                }
                .onChange(of: hiddenSources) { _, value in UserDefaults.standard.set(value.sorted(), forKey: calendarPreferencesKey) }
                .fullScreenCover(item: $viewing) { NativeMediaViewer(initial: $0, files: files, client: client) }
                .sheet(item: $document) { file in
                    if file.fileExtension == "epub" {
                        NavigationStack { BookReadingView(files: [file], client: client).toolbar { Button("Close") { document = nil } } }
                    } else { NativeDocumentView(file: file, client: client) }
                }
                .sheet(item: $editingEvent) { NativeCalendarEditor(event: $0, client: client) { restart() } }
                .sheet(isPresented: $addingEvent) { NativeCalendarEditor(event: nil, client: client, selectedDate: calendarDate) { restart() } }
                .sheet(isPresented: $showTools) { NativeCalendarTools(client: client, hiddenSources: $hiddenSources) { restart() } }
        }
        .task(id: attempt) { await load(attempt, force: forceRead) }
        .task(id: attempt) {
            let current = attempt
            do { try await Task.sleep(for: .seconds(15)) } catch { return }
            guard current == attempt else { return }
            for key in reading { failures[key] = "Taking longer than expected. You can retry now." }
            reading.removeAll()
        }
        .onReceive(NotificationCenter.default.publisher(for: .homesteadConnectionRecovered)) { notification in
            guard let sender = notification.object as? HomesteadClient, sender === client, busy else { return }
            guard !retriedRead || notification.userInfo?["hadWarning"] as? Bool == true else { return }
            restart(automatic: true)
        }
    }
    private var home: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Family Home").font(.largeTitle.bold())
            Text("Coming Up").font(.title2.bold())
            ForEach(Array(events.filter { $0.date >= Self.today }.prefix(8))) { event in eventRow(event) }
            if events.isEmpty && !busy { Text("No upcoming household events.").foregroundStyle(.secondary) }
            Text("Recent Memories").font(.title2.bold())
            gallery(Array(files.filter { !$0.playable }.prefix(12)))
        }
    }
    @ViewBuilder private var archiveContent: some View {
        Text("Family Archive").font(.largeTitle.bold())
        switch tab {
        case "Photos": gallery(files.filter { !$0.playable })
        case "Videos": gallery(files.filter(\.video))
        case "Albums": records(archive, symbol: "photo.on.rectangle")
        case "Timeline": ForEach(events) { eventRow($0) }; if events.isEmpty && !busy { empty("No family timeline events", "calendar") }
        case "Documents": documents(archive.flatMap(\.documents))
        case "Tagged People": records(people, symbol: "person")
        default: gallery(Array(files.filter { !$0.playable }.prefix(24)))
        }
    }
    private var households: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Households").font(.largeTitle.bold())
            if tab == "Shared Calendar" { ForEach(events) { eventRow($0) } }
            else if tab == "Shared Libraries" {
                ForEach(allowed.filter { $0 != .households }) { library in Button(library.title) { navigate(library) }.frame(minHeight: 44) }
            } else {
                let rows = FamilyCatalog.records(index, library: "households")
                if rows.isEmpty && !busy {
                    Text(tab == "Invites" ? "No household invitations." : "No connected households.").font(.headline)
                    Text("Remote household linking is planned on the server; no connections are invented here.").foregroundStyle(.secondary)
                } else { records(rows, symbol: "house") }
            }
        }
    }
    private var familyTree: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Family Tree").font(.largeTitle.bold())
            if people.isEmpty && !busy { empty("No family relationships are available", "tree") }
            ForEach(people) { person in
                VStack(alignment: .leading, spacing: 10) {
                    Text(person.title).font(.title3.bold())
                    let links = person.metadata["relationships"]?.list ?? []
                    ForEach(Array(links.enumerated()), id: \.offset) { _, link in
                        let id = link["profileId"]?.text ?? link["personId"]?.text ?? ""
                        if let related = people.first(where: { $0.id == id }) {
                            Label((link["relationshipType"]?.text ?? link["type"]?.text ?? "Family") + " · " + related.title, systemImage: "arrow.turn.down.right")
                        }
                    }
                }.padding().frame(maxWidth: .infinity, alignment: .leading).homesteadPanel(radius: 16)
            }
        }
    }
    private var calendar: some View {
        FamilyPlannerView(events: events, busy: busy, hiddenSources: hiddenSources, date: $calendarDate, mode: $calendarMode,
                          add: { addingEvent = true }, tools: { showTools = true }, open: { editingEvent = $0 })
    }
    private func eventRow(_ event: FamilyCalendarEvent) -> some View {
        PlannerCard(event: event, now: Date(), compact: false) { editingEvent = event }
    }
    private func records(_ values: [FamilyRecord], symbol: String) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 140, maximum: 220))], alignment: .leading) {
            ForEach(values) { record in
                NavigationLink { NativeFamilyRecordDetails(record: record, client: client) } label: {
                    PosterTile(title: record.title, subtitle: record.subtitle, path: record.poster, symbol: symbol, client: client)
                }.buttonStyle(.plain)
            }
            if values.isEmpty && !busy { empty("No items in this library", symbol) }
        }
    }
    private func gallery(_ values: [ProfileMediaFile]) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 100, maximum: 180))], alignment: .leading) {
            ForEach(values) { file in
                Button { viewing = file } label: {
                    VStack(alignment: .leading) {
                        NativeArtwork(path: file.video ? nil : file.path, client: client, symbol: file.video ? "play.rectangle" : "photo")
                            .frame(height: 140).clipShape(RoundedRectangle(cornerRadius: 12))
                        Text(file.title).font(.caption).lineLimit(2)
                    }
                }.buttonStyle(.plain)
            }
            if values.isEmpty && !busy { empty("No media in this section", "photo") }
        }
    }
    private func documents(_ values: [ProfileMediaFile]) -> some View {
        VStack(alignment: .leading) {
            ForEach(values) { file in Button { document = file } label: { Label(file.title, systemImage: "doc").frame(minHeight: 44) } }
            if values.isEmpty && !busy { empty("No documents", "doc") }
        }
    }
    private func empty(_ title: String, _ symbol: String) -> some View { ContentUnavailableView(title, systemImage: symbol) }
    private func symbol(_ section: FamilySection) -> String {
        switch section {
        case .home: return "house"; case .archive: return "photo.on.rectangle"; case .households: return "house.fill"
        case .tree: return "tree"; case .pets: return "pawprint"; case .calendar: return "calendar"; case .recipes: return "fork.knife"
        }
    }
    private static var today: String {
        dateString(Date())
    }
    private static func dateString(_ date: Date) -> String {
        FamilyCalendarDate.formatter("yyyy-MM-dd").string(from: date)
    }
    private func restart(force: Bool = false, automatic: Bool = false) {
        retriedRead = automatic
        forceRead = force
        attempt = UUID()
    }
    private func load(_ current: UUID, force: Bool) async {
        guard current == attempt, !client.isClosed else { return }
        failures = [:]; reading = []
        let needsCalendar = allowed.contains(.calendar) && [.home, .calendar, .archive, .households].contains(section)
        if section != .calendar { reading.insert("library") }
        if needsCalendar { reading.insert("calendar") }
        if section == .tree || section == .archive { reading.insert("people") }
        async let library: Void = read("library", current, force)
        async let schedule: Void = read("calendar", current, force)
        async let peopleRead: Void = read("people", current, force)
        _ = await (library, schedule, peopleRead)
        if current == attempt && failures.isEmpty && !Task.isCancelled { retriedRead = false }
    }
    private func read(_ key: String, _ current: UUID, _ force: Bool) async {
        guard current == attempt, reading.contains(key) else { return }
        defer { if current == attempt { reading.remove(key) } }
        do {
            let value: IndexValue
            switch key {
            case "calendar": value = try await client.request("api/calendar", timeout: 10)
            case "people": value = try await client.request("media/people/people.json", timeout: 6)
            default: value = try await client.searchIndex(force: force)
            }
            guard !Task.isCancelled, current == attempt, !client.isClosed else { return }
            failures[key] = nil
            switch key {
            case "calendar": events = FamilyCatalog.events(value)
            case "people": peopleOverride = value["people"] ?? .array([])
            default: index = value
            }
        } catch {
            guard !Task.isCancelled, current == attempt else { return }
            if case CompanionError.unauthorized = error {
                index = .object([:]); events = []; peopleOverride = nil
            }
            if key == "people" && !ConnectionRecovery.isTransient(error) { failures[key] = nil; return }
            failures[key] = error.localizedDescription
        }
    }
}

struct NativeFamilyRecordDetails: View {
    let record: FamilyRecord
    let client: HomesteadClient
    @Environment(\.dynamicTypeSize) private var size
    private var profileLayout: AnyLayout {
        size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12)) :
            AnyLayout(HStackLayout(spacing: 16))
    }
    @State private var tab = "Overview"
    @State private var viewing: ProfileMediaFile?
    @State private var document: ProfileMediaFile?
    private var tabs: [String] {
        record.library == "pets" ? ["Overview", "Meals", "Health", "Photos", "Videos", "Documents", "Notes"] : ["Overview", "Photos", "Videos", "Documents", "Notes"]
    }
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let banner = record.banner { NativeArtwork(path: banner, client: client).frame(height: 190).clipShape(RoundedRectangle(cornerRadius: 18)) }
                profileLayout {
                    NativeArtwork(path: record.poster, client: client, symbol: record.library == "pets" ? "pawprint" : "person").frame(width: 100, height: 145).clipShape(RoundedRectangle(cornerRadius: 14))
                    VStack(alignment: .leading, spacing: 8) {
                        Text(record.title).font(.title2.bold()).accessibilityAddTraits(.isHeader)
                        if !record.subtitle.isEmpty { Text(record.subtitle).foregroundStyle(.secondary) }
                    }
                }
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack {
                        ForEach(tabs, id: \.self) { value in
                            Button { tab = value } label: { Text(value).homesteadLibraryPill(selected: tab == value) }.buttonStyle(.plain)
                        }
                    }
                }
                if tab == "Photos" || tab == "Videos" {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 100))]) {
                        ForEach(record.files.filter { tab == "Videos" ? $0.video : !$0.playable }) { file in
                            Button { viewing = file } label: {
                                NativeArtwork(path: file.video ? nil : file.path, client: client, symbol: file.video ? "play.rectangle" : "photo")
                                    .frame(height: 150).clipShape(RoundedRectangle(cornerRadius: 12))
                            }.buttonStyle(.plain)
                        }
                    }
                } else if tab == "Documents" {
                    ForEach(record.documents) { file in Button { document = file } label: { Label(file.title, systemImage: "doc").frame(minHeight: 44) } }
                    if record.documents.isEmpty { Text("No documents.").foregroundStyle(.secondary) }
                } else if tab == "Overview" {
                    ForEach(["description", "bio", "species", "breed", "sex", "age", "weight", "birthday", "role"], id: \.self) { key in
                        if let value = record.metadata[key]?.text, !value.isEmpty {
                            VStack(alignment: .leading) { Text(key.capitalized).font(.caption.bold()); Text(value) }.padding().frame(maxWidth: .infinity, alignment: .leading).homesteadPanel(radius: 14)
                        }
                    }
                } else {
                    let fields = FamilyCatalog.detailFields(record.metadata[tab.lowercased()])
                    ForEach(fields) { field in
                        VStack(alignment: .leading, spacing: 6) {
                            if !field.label.isEmpty { Text(field.label).font(.caption.bold()).foregroundStyle(.secondary) }
                            Text(field.value).textSelection(.enabled)
                        }.padding().frame(maxWidth: .infinity, alignment: .leading).homesteadPanel(radius: 14)
                    }
                    if fields.isEmpty { Text("No \(tab.lowercased()) recorded.").foregroundStyle(.secondary) }
                }
            }.padding()
        }.homesteadCanvas().navigationTitle(record.library == "pets" ? "" : record.title).navigationBarTitleDisplayMode(.inline).toolbar(.visible, for: .navigationBar)
            .fullScreenCover(item: $viewing) { NativeMediaViewer(initial: $0, files: record.files, client: client) }
            .sheet(item: $document) { file in
                if file.fileExtension == "epub" {
                    NavigationStack {
                        BookReadingView(files: [file], client: client)
                            .toolbar { Button("Close") { document = nil } }
                    }
                } else {
                    NativeDocumentView(file: file, client: client)
                }
            }
    }
}

private func plannerColor(_ name: String) -> Color {
    let palette: [Color] = [.blue, .purple, .mint, .orange, .pink, .indigo, .green]
    let hash = name.utf8.reduce(UInt32(0)) { ($0 &* 31) &+ UInt32($1) }
    return palette[Int(hash) % palette.count]
}

private struct PlannerCard: View {
    let event: FamilyCalendarEvent
    let now: Date
    let compact: Bool
    let action: () -> Void
    var body: some View {
        let name = event.row["personName"]?.text ?? ""
        let tint = plannerColor(name.isEmpty ? event.kind : name)
        let active = event.active(at: now)
        Button(action: action) {
            HStack(spacing: 12) {
                Capsule().fill(tint).frame(width: 4)
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        if active { Label("Now", systemImage: "clock.fill").foregroundStyle(tint) }
                        else if compact, let start = event.startsAt { Text(start, style: .relative) }
                        else if let start = event.startsAt { Text(start.formatted(.dateTime.month(.abbreviated).day())) }
                        Spacer()
                        Text(event.kind.capitalized).foregroundStyle(.secondary)
                    }.font(.caption.bold())
                    Text(event.title).font(.headline).lineLimit(compact ? 2 : nil)
                    Text(event.timeRange).font(.subheadline.monospacedDigit())
                    if !compact && !event.summary.isEmpty { Text(event.summary).font(.caption).foregroundStyle(.secondary) }
                }
            }.padding(14).frame(maxWidth: .infinity, alignment: .leading)
                .background(tint.opacity(active ? 0.18 : 0.06), in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(tint.opacity(active ? 0.9 : 0.28)))
        }.buttonStyle(.plain)
    }
}

private struct FamilyPlannerView: View {
    let events: [FamilyCalendarEvent]
    let busy: Bool
    let hiddenSources: Set<String>
    @Binding var date: Date
    @Binding var mode: String
    let add: () -> Void
    let tools: () -> Void
    let open: (FamilyCalendarEvent) -> Void
    @State private var selectedPerson: String?
    @State private var hiddenKinds = Set<String>()
    private var visible: [FamilyCalendarEvent] {
        events.filter { event in
            !hiddenSources.contains(event.row["sourceId"]?.text ?? "") && !hiddenKinds.contains(event.kind)
                && (selectedPerson == nil || event.row["personName"]?.text == selectedPerson || event.row["assignedDriver"]?.text == selectedPerson)
        }
    }
    private var days: [Date] {
        let cal = Calendar.current
        let first = mode == "Week" ? cal.dateInterval(of: .weekOfYear, for: date)?.start ?? date : date
        let count = mode == "Week" ? 7 : (mode == "Agenda" ? 14 : 1)
        return (0..<count).compactMap { cal.date(byAdding: .day, value: $0, to: first) }
    }
    private func move(_ direction: Int) {
        let component: Calendar.Component = mode == "Month" ? .month : .day
        date = Calendar.current.date(byAdding: component, value: direction * days.count, to: date) ?? date
    }
    private var navigation: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Family calendar").font(.title2.bold())
                Spacer()
                Button(action: add) { Image(systemName: "plus").frame(width: 30, height: 30) }
                    .buttonStyle(.borderedProminent).buttonBorderShape(.circle).accessibilityLabel("Add event")
            }
            Button("Sources & Schedule Import", action: tools).font(.subheadline)
            Picker("Calendar view", selection: $mode) {
                ForEach(["Agenda", "Day", "Week", "Month"], id: \.self) { Text($0).tag($0) }
            }.pickerStyle(.segmented)
            HStack {
                Button { move(-1) } label: { Image(systemName: "chevron.left").frame(width: 32,height: 44) }.accessibilityLabel("Previous period")
                DatePicker("Go to date", selection: $date, displayedComponents: .date).labelsHidden()
                Spacer()
                Button("Today") { date = Date() }
                Button { move(1) } label: { Image(systemName: "chevron.right").frame(width: 32,height: 44) }.accessibilityLabel("Next period")
            }
            if mode == "Month" {
                DatePicker("Calendar date", selection: $date, displayedComponents: .date).datePickerStyle(.graphical)
            }
        }
    }
    private func chip(_ name: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Circle().fill(plannerColor(name)).frame(width: 8, height: 8)
                Text(name).font(.subheadline.weight(.medium))
                if selected { Image(systemName: "checkmark").font(.caption) }
            }.padding(.horizontal, 12).padding(.vertical, 9)
                .background(plannerColor(name).opacity(selected ? 0.22 : 0.06), in: Capsule())
        }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
    }
    private var filters: some View {
        let names = Set(events.flatMap { [$0.row["personName"]?.text, $0.row["assignedDriver"]?.text].compactMap { $0 } }.filter { !$0.isEmpty })
        return VStack(alignment: .leading, spacing: 6) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack {
                    chip("Everyone", selected: selectedPerson == nil) { selectedPerson = nil }
                    ForEach(names.sorted(), id: \.self) { name in
                        chip(name, selected: selectedPerson == name) { selectedPerson = selectedPerson == name ? nil : name }
                    }
                }
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack {
                    ForEach(Set(events.map(\.kind)).sorted(), id: \.self) { kind in
                        chip(kind.capitalized, selected: !hiddenKinds.contains(kind)) {
                            if hiddenKinds.contains(kind) { hiddenKinds.remove(kind) } else { hiddenKinds.insert(kind) }
                        }
                    }
                }
            }
        }
    }
    @ViewBuilder private func agenda(now: Date) -> some View {
        let rows = visible
        let next = rows.filter { !$0.allDay && (($0.endsAt ?? $0.startsAt ?? .distantPast) > now) }.prefix(3)
        if !next.isEmpty && mode == "Agenda" {
            Text("Up next").font(.headline)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack {
                    ForEach(next) { event in
                        PlannerCard(event: event, now: now, compact: true) { open(event) }.frame(width: 250)
                    }
                }
            }
        }
        let dates = days.filter { day in mode == "Week" || rows.contains { $0.occurs(on: day) } }
        if dates.isEmpty && !busy { Text("No matching events in this period.").foregroundStyle(.secondary) }
        ForEach(dates, id: \.self) { day in
            let items = rows.filter { $0.occurs(on: day) }
            HStack {
                Text(day.formatted(.dateTime.weekday(.wide).month(.abbreviated).day())).font(.headline)
                Spacer()
                if Calendar.current.isDateInToday(day) { Text("Today").foregroundStyle(Color.accentColor) }
                Text(String(items.count)).foregroundStyle(.secondary)
            }
            ForEach(items) { event in
                PlannerCard(event: event, now: now, compact: false) { open(event) }
            }
        }
    }
    var body: some View {
        LazyVStack(alignment: .leading, spacing: 14) {
            navigation
            filters
            TimelineView(.periodic(from: .now, by: 60)) { context in
                VStack(alignment: .leading, spacing: 12) { agenda(now: context.date) }
            }
        }
    }
}
