import SwiftUI
import UIKit
import AVFoundation
import Observation

extension HomeLook {
    func color(_ key: KeyPath<HomeLook, String>) -> Color {
        let hex = String(self[keyPath: key].dropFirst())
        guard hex.count == 6, let rgb = UInt32(hex, radix: 16) else { return .primary }
        return Color(red: Double((rgb >> 16) & 255)/255, green: Double((rgb >> 8) & 255)/255, blue: Double(rgb & 255)/255)
    }
}

@MainActor @Observable
final class HomeStudioState {
    let scope: String
    init(scope: String = "home") { self.scope = scope }
    var isLibrary: Bool { scope != "home" }
    var account = HomeDesign()
    var device = HomeDesign()
    var draft = HomeDesign()
    var local = true
    var editing = false
    var files = [HomeAsset]()
    var ready = false
    var busy = false
    var error: String?
    private var key: String?
    private var generation = UUID()

    var inherited: HomeDesign { local ? account : HomeDesign() }
    var effective: HomeDesign { editing ? draft.over(inherited) : device.over(account) }
    var modified: Bool { draft != (local ? device : account) }

    func load(_ model: CompanionModel) async {
        let token = UUID()
        generation = token
        ready = false
        editing = false
        busy = false
        key = model.appearanceKey
        func stored(_ suffix: String) -> HomeDesign {
            guard let key, let data = UserDefaults.standard.data(forKey: key + suffix),
                  let value = try? JSONDecoder().decode(HomeDesign.self, from: data) else { return HomeDesign() }
            return value.over(HomeDesign())
        }
        device = stored(".\(scope).device")
        account = stored(".\(scope).account")
        guard let key, let client = model.client else { return }
        guard let reply: HomeStudioResponse = try? await client.request("api/appearance/config", timeout: 10),
              reply.ok, token == generation, model.client === client, model.appearanceKey == key, !Task.isCancelled else { return }
        account = reply.design(for: scope)
        ready = true
        UserDefaults.standard.set(try? JSONEncoder().encode(account), forKey: key + ".\(scope).account")
    }

    func begin(local: Bool) {
        self.local = local
        draft = local ? device : account
        error = nil
        editing = true
    }

    func save(_ model: CompanionModel) async {
        guard !busy, let key, key == model.appearanceKey else { return }
        let token = generation
        busy = true
        defer { if token == generation { busy = false } }
        do {
            let data = try JSONEncoder().encode(draft)
            if local {
                UserDefaults.standard.set(data, forKey: key + ".\(scope).device")
                device = draft
            } else {
                guard ready, let client = model.client else { throw CancellationError() }
                let body = try JSONEncoder().encode(HomeStudioSave(scopeId: "\(scope):studio", values: .init(homeStudio: draft)))
                let reply: HomeStudioResponse = try await client.request("api/appearance/config", method: "PATCH", body: body)
                guard token == generation, model.client === client, key == model.appearanceKey else { return }
                guard reply.ok else { throw CancellationError() }
                account = reply.design(for: scope)
                UserDefaults.standard.set(try JSONEncoder().encode(account), forKey: key + ".\(scope).account")
            }
            editing = false
        } catch {
            if token == generation { self.error = "Couldn’t save appearance settings. Your preview is still open. Please retry." }
        }
    }
}

struct HomeBackground: View {
    let look: HomeLook?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shifted = false
    var body: some View {
        if let look, look.theme != "Default" {
            ZStack {
                look.color(\.base)
                if look.theme == "Aurora" {
                    RadialGradient(colors: [.mint.opacity(0.38), .clear], center: shifted ? .topTrailing : .topLeading, startRadius: 0, endRadius: 420)
                    RadialGradient(colors: [.indigo.opacity(0.5), .clear], center: shifted ? .bottomLeading : .trailing, startRadius: 0, endRadius: 490)
                }
            }.ignoresSafeArea().onAppear {
                if look.theme == "Aurora" && !reduceMotion {
                    withAnimation(.easeInOut(duration: 18).repeatForever(autoreverses: true)) { shifted = true }
                }
            }
        } else { HomesteadBackdrop() }
    }
}

struct HomeSurface: ViewModifier {
    let look: HomeLook?
    @Environment(\.accessibilityReduceTransparency) private var solid
    @ViewBuilder func body(content: Content) -> some View {
        if let look, look.theme != "Default" {
            content.background {
                RoundedRectangle(cornerRadius: 16).fill(look.color(\.panel).opacity(solid ? 1 : Double(min(100,max(0,look.opacity)))/100))
                    .overlay { RoundedRectangle(cornerRadius: 16).stroke(look.color(\.accent).opacity(0.28)) }
            }
        } else { content.homesteadPanel(radius: 16) }
    }
}

struct HomeShelf<Content: View>: View {
    let design: HomeDesign
    let defaultGap: CGFloat?
    @ViewBuilder let content: () -> Content
    var body: some View {
        let gap = design.spacing.map { CGFloat($0) } ?? defaultGap
        if design.grid == true {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: CGFloat(design.tileSize ?? 140)), spacing: gap, alignment: .top)], alignment: .leading, spacing: gap) { content() }
        } else {
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: gap) { content() }
            }.scrollIndicators(.hidden)
        }
    }
}

struct HomeStudioSheet: View {
    @Bindable var studio: HomeStudioState
    let model: CompanionModel
    @State private var confirmSwitch = false
    private var look: HomeLook { studio.effective.look ?? .preset("Default") }
    private func custom(_ change: (inout HomeLook) -> Void) {
        var value = look
        value.theme = "Custom"
        change(&value)
        studio.draft.look = value
    }
    private func color(_ label: String, _ field: WritableKeyPath<HomeLook,String>) -> some View {
        ColorPicker(label, selection: Binding(get: { look.color(field) }, set: { color in
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
            guard UIColor(color).getRed(&r, green: &g, blue: &b, alpha: &a) else { return }
            let parts = [r,g,b].map { Int((min(1,max(0,$0))*255).rounded()) }
            custom { $0[keyPath: field] = String(format: "#%02x%02x%02x", parts[0], parts[1], parts[2]) }
        }), supportsOpacity: false)
    }
    private func toggle(_ title: String, _ field: WritableKeyPath<HomeDesign,Bool?>, fallback: Bool = true) -> some View {
        HStack {
            Toggle(title, isOn: Binding(get: { studio.effective[keyPath: field] ?? fallback }, set: { studio.draft[keyPath: field] = $0 }))
            if studio.draft[keyPath: field] != nil {
                Button { studio.draft[keyPath: field] = nil } label: { Image(systemName: "arrow.uturn.backward") }
                    .buttonStyle(.borderless).accessibilityLabel("Inherit " + title)
            }
        }
    }
    private func slider(_ title: String, _ field: WritableKeyPath<HomeDesign,Int?>, fallback: Int, range: ClosedRange<Double>) -> some View {
        let number = studio.effective[keyPath: field] ?? fallback
        return VStack {
            HStack {
                Text(title)
                Spacer()
                Text("\(number) pt").monospacedDigit().foregroundStyle(.secondary)
                if studio.draft[keyPath: field] != nil {
                    Button("Inherit") { studio.draft[keyPath: field] = nil }.buttonStyle(.borderless)
                }
            }
            Slider(value: Binding(get: { Double(studio.effective[keyPath: field] ?? fallback) },
                                  set: { studio.draft[keyPath: field] = Int($0) }), in: range, step: 1).accessibilityLabel(title)
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(MediaCategory(rawValue: studio.scope)?.title ?? "Home").font(.headline)
                    Picker("Save for", selection: Binding(get: { studio.local }, set: { next in
                        if next != studio.local {
                            if studio.modified { confirmSwitch = true } else { studio.begin(local: next) }
                        }
                    })) {
                        Text("This device").tag(true)
                        Text("My account").tag(false)
                    }.pickerStyle(.segmented).disabled(!studio.ready)
                } footer: {
                    Text(!studio.ready ? "Account sync unavailable. You can still customize this device." :
                            studio.local ? "Device settings take priority over your account." : "Previewing your account without device overrides.")
                }
                Section("Theme") {
                    ForEach(["Default","Light","Dark","Aurora","Custom"], id: \.self) { name in
                        Button {
                            if name == "Custom" { custom { _ in } } else { studio.draft.look = .preset(name) }
                        } label: {
                            HStack {
                                let swatch = name == "Custom" ? look : HomeLook.preset(name)
                                RoundedRectangle(cornerRadius: 9).fill(LinearGradient(colors: [swatch.color(\.base),swatch.color(\.accent)], startPoint: .bottomLeading, endPoint: .topTrailing)).frame(width: 42,height: 30)
                                Text(name).foregroundStyle(.primary)
                                Spacer()
                                if look.theme == name { Image(systemName: "checkmark") }
                            }
                        }
                    }
                    if studio.draft.look != nil { Button("Inherit theme") { studio.draft.look = nil } }
                }
                if look.theme == "Custom" {
                    Section("Colors") {
                        color("Background", \.base)
                        color("Panels", \.panel)
                        color("Text", \.ink)
                        color("Accent", \.accent)
                        Text("Panel opacity \(look.opacity)%")
                        Slider(value: Binding(get: { Double(look.opacity) }, set: { value in custom { $0.opacity = Int(value) } }), in: 0...100, step: 1).accessibilityLabel("Panel opacity")
                    }
                }
                Section("Background media") {
                    HomeMediaLink(studio: studio, music: false)
                    HomeMediaLink(studio: studio, music: true)
                }
                Section("Layout") {
                    slider("Poster width", \.tileSize, fallback: 140, range: 96...220)
                    slider("Spacing", \.spacing, fallback: 14, range: 6...32)
                    if studio.isLibrary {
                        Picker("View", selection: Binding(get: { studio.effective.layout ?? "grid" },
                                                          set: { studio.draft.layout = $0 })) {
                            Text("Grid").tag("grid")
                            Text("List").tag("list")
                            Text("Carousel").tag("carousel")
                        }.pickerStyle(.segmented)
                        if studio.draft.layout != nil { Button("Inherit view") { studio.draft.layout = nil } }
                        slider("Title size", \.titleSize, fallback: 15, range: 12...24)
                        toggle("Titles", \.showTitle)
                        toggle("Release years", \.showYear)
                        toggle("Descriptions", \.showOverview, fallback: false)
                        if studio.scope != "books" { Text("Choose a photo, theme music or trailer from Banner on each title’s detail page.").font(.caption) }
                    } else {
                        toggle("Grid instead of scrolling rows", \.grid, fallback: false)
                        toggle("Recently Added first", \.recentFirst, fallback: false)
                    }
                }
                if !studio.isLibrary {
                    if studio.local {
                        Section("Pinned libraries on this device") {
                            Picker("Display", selection: Binding(
                                get: { studio.effective.compactPins == true },
                                set: { studio.draft.compactPins = $0 }
                            )) {
                                Text("Standard").tag(false)
                                Text("Compact").tag(true)
                            }.pickerStyle(.segmented)
                        }
                    }
                    Section("Sections") {
                        toggle("Library counts", \.libraryStats)
                        toggle("Continue", \.continueWatching)
                        toggle("Recently Added", \.recentlyAdded)
                    }
                }
                Button(studio.local ? "Reset device to account" : "Reset account to defaults") { studio.draft = HomeDesign() }
                if let error = studio.error { Text(error).foregroundStyle(.red) }
            }
            .disabled(studio.busy)
            .navigationTitle("Appearance Studio").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { studio.editing = false }.disabled(studio.busy) }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { Task { await studio.save(model) } }.disabled(studio.busy) }
            }
            .confirmationDialog("Discard unsaved preview changes?", isPresented: $confirmSwitch) {
                Button("Discard changes", role: .destructive) { studio.begin(local: !studio.local) }
            }
        }.presentationDetents([.medium,.large]).presentationDragIndicator(.visible).interactiveDismissDisabled(studio.busy)
    }
}

struct HomeAsset: Identifiable, Sendable {
    let id: String
    let label: String
    let file: ProfileMediaFile

    static func choices(_ media: [MediaItem]) -> [HomeAsset] {
        var seen = Set<String>()
        var duplicates = Set<String>()
        var files = [HomeAsset]()
        for item in media where [.movies, .photos, .music].contains(item.category) {
            for file in item.files {
                guard file.path.hasPrefix("/"), !file.path.hasPrefix("//"),
                      ["mp3","m4a","aac","wav","mp4","mov","m4v","jpg","jpeg","png","webp","gif"].contains(file.fileExtension),
                      item.category != .movies || file.video,
                      item.category != .music || file.audio else { continue }
                let query = URLComponents(string: file.path)?.queryItems
                let path = file.path.hasPrefix("/api/file?") ? query?.first(where: { $0.name == "path" })?.value ?? "" : file.path
                let name = (path as NSString).lastPathComponent
                guard !name.isEmpty else { continue }
                let id = item.id + "/" + name
                guard seen.insert(id).inserted else { duplicates.insert(id); continue }
                files.append(HomeAsset(id: id, label: item.title + " · " + name, file: file))
            }
        }
        return files.filter { !duplicates.contains($0.id) }
    }
}

private struct HomeMediaLink: View {
    @Bindable var studio: HomeStudioState
    let music: Bool
    @State private var search = ""
    private var title: String { music ? "Music" : "Photo or video" }
    private var field: WritableKeyPath<HomeDesign,String?> { music ? \.music : \.backdrop }
    private var selected: String { studio.effective[keyPath: field] ?? "" }
    var body: some View {
        NavigationLink {
            List {
                Button("Inherit") { studio.draft[keyPath: field] = nil }
                Button("None") { studio.draft[keyPath: field] = "" }
                ForEach(studio.files.filter { $0.file.audio == music && (search.isEmpty || $0.label.localizedCaseInsensitiveContains(search)) }) { asset in
                    Button {
                        studio.draft[keyPath: field] = asset.id
                    } label: {
                        HStack {
                            Text(asset.label).lineLimit(2)
                            if asset.id == selected { Spacer(); Image(systemName: "checkmark") }
                        }
                    }
                }
            }.searchable(text: $search, prompt: "Search library files").navigationTitle(title)
        } label: {
            VStack(alignment: .leading) {
                Text(title)
                Text(selected.isEmpty ? "None" : studio.files.first(where: { $0.id == selected })?.label ?? "Unavailable")
                    .font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
    }
}

@MainActor @Observable
final class HomeLoop {
    private(set) var player: AVQueuePlayer?
    private var looper: AVPlayerLooper?
    private(set) var playing = false
    func start(_ file: ProfileMediaFile, client: HomesteadClient, muted: Bool) {
        stop()
        guard let url = ProfileMediaFile.url(path: file.path, server: client.baseURL, preview: false) else { return }
        let asset = AVURLAsset(url: url, options: [AVURLAssetHTTPCookiesKey: client.familySessionCookies])
        let queue = AVQueuePlayer()
        queue.isMuted = muted
        looper = AVPlayerLooper(player: queue, templateItem: AVPlayerItem(asset: asset))
        player = queue
        playing = true
        queue.play()
    }
    func stop() {
        player?.pause()
        looper?.disableLooping()
        looper = nil
        player = nil
        playing = false
    }
}

final class HomeMovieView: UIView {
    override class var layerClass: AnyClass { AVPlayerLayer.self }
}
struct HomeMovieLayer: UIViewRepresentable {
    let player: AVQueuePlayer
    func makeUIView(context: Context) -> HomeMovieView { HomeMovieView() }
    func updateUIView(_ view: HomeMovieView, context: Context) {
        let layer = view.layer as? AVPlayerLayer
        layer?.videoGravity = .resizeAspectFill
        layer?.player = player
    }
}

struct HomeWallpaper: View {
    let file: ProfileMediaFile?
    let client: HomesteadClient?
    let loop: HomeLoop
    var body: some View {
        if let file {
            if file.video, let player = loop.player {
                HomeMovieLayer(player: player).opacity(0.6).allowsHitTesting(false)
            } else if !file.video && !file.audio {
                NativeArtwork(path: file.path, client: client).opacity(0.6).allowsHitTesting(false)
            }
        }
    }
}
