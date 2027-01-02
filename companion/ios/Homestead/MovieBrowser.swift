import SwiftUI

struct StudioLibraryBrowser: View {
    @Environment(\.homesteadAppearance) private var appearance
    @Bindable var model: CompanionModel
    let items: [MediaItem]
    @Binding var limit: Int
    @Bindable var studio: HomeStudioState
    @State private var video = HomeLoop()
    @State private var audio = HomeLoop()
    @State private var visible = false
    @State private var suspended = false
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private var backdrop: ProfileMediaFile? {
        guard let id = design.backdrop, !id.isEmpty else { return nil }
        return studio.files.first { $0.id == id && !$0.file.audio }?.file
    }
    private var music: ProfileMediaFile? {
        guard let id = design.music, !id.isEmpty else { return nil }
        return studio.files.first { $0.id == id && $0.file.audio }?.file
    }
    private var activeVideo: ProfileMediaFile? {
        guard phase == .active, visible, !reduceMotion, !suspended, let file = backdrop, file.video else { return nil }
        return file
    }
    @ViewBuilder private var playbackControls: some View {
        if let music, let client = model.client {
            Button {
                if audio.playing { audio.stop() } else { audio.start(music, client: client, muted: false) }
            } label: { Image(systemName: audio.playing ? "stop.fill" : "music.note").frame(width: 38,height: 44) }
                .accessibilityLabel(audio.playing ? "Stop background music" : "Play background music")
        }
        if backdrop?.video == true && !reduceMotion {
            Button { suspended.toggle() } label: {
                Image(systemName: suspended ? "play.fill" : "pause.fill").frame(width: 38,height: 44)
            }.accessibilityLabel(suspended ? "Resume background" : "Pause background")
        }
    }
    @Environment(\.colorScheme) private var scheme
    private var design: HomeDesign { studio.effective }
    private var palette: HomeLook? {
        guard let look = design.look, look.theme != "Default" else { return nil }
        return look
    }
    private var homeScheme: ColorScheme {
        guard let palette else { return scheme }
        return palette.theme == "Light" ? .light : .dark
    }

    private var width: CGFloat { CGFloat(design.tileSize ?? 96) }
    private var gap: CGFloat { CGFloat(design.spacing ?? 10) }
    private var list: Bool { design.layout == "list" }

    private var cards: some View {
        libraryPage(items, limit: $limit) { item in
            NavigationLink(value: item) {
                MovieTile(item: item, client: model.client, design: design, palette: palette)
                    .frame(width: design.layout == "carousel" ? CGFloat(design.tileSize ?? 140) : nil)
            }.buttonStyle(.plain).accessibilityLabel(item.title)
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                MediaLoadStatus(model: model)
                NavigationLink {
                    SharedCollectionsView(client: model.client)
                } label: {
                    HStack {
                        Label("Shared Collections", systemImage: "rectangle.stack")
                        Spacer()
                        Image(systemName: "chevron.right").font(.caption)
                    }.padding(14).modifier(HomeSurface(look: palette))
                }.buttonStyle(.plain)
                HStack {
                    Text("\(items.count) items").font(.subheadline).foregroundStyle(.secondary)
                    Spacer()
                    playbackControls

                }
                if design.layout == "carousel" {
                    ScrollView(.horizontal) {
                        LazyHStack(alignment: .top, spacing: gap) { cards }.scrollTargetLayout()
                    }.scrollTargetBehavior(.viewAligned)
                } else {
                    let column = GridItem(.adaptive(minimum: width, maximum: design.tileSize == nil ? 150 : width * 1.4), spacing: gap)
                    LazyVGrid(columns: list ? [GridItem(.flexible())] : [column],
                              alignment: .leading, spacing: CGFloat(design.spacing ?? 16)) { cards }
                }
                if items.isEmpty && model.mediaLoaded && model.mediaError == nil {
                    ContentUnavailableView("No matching media", systemImage: "magnifyingglass")
                }
            }.padding().frame(maxWidth: 1100).frame(maxWidth: .infinity)
        }
            .scrollContentBackground(.hidden)
            .background {
                HomeBackground(look: palette).id(palette?.theme)
                HomeWallpaper(file: backdrop, client: model.client, loop: video)
            }
            .environment(\.colorScheme, homeScheme)
            .foregroundStyle(palette?.color(\.ink) ?? Color.primary)
            .tint(palette?.color(\.accent) ?? appearance.color)
            .onAppear { visible = true }
            .onDisappear { visible = false; audio.stop(); video.stop() }
            .onChange(of: phase) { _, next in if next != .active { audio.stop() } }
            .onChange(of: studio.editing) { _, editing in if editing { audio.stop() } }
            .onChange(of: music) { _, _ in audio.stop() }
            .task(id: activeVideo) {
                video.stop()
                if let file = activeVideo, let client = model.client { video.start(file, client: client, muted: true) }
            }
            .task(id: model.accountRevision) { await studio.load(model) }
            .task(id: model.mediaUpdatedAt) {
                let media = model.media
                let items = await Task.detached(priority: .utility) { HomeAsset.choices(media) }.value
                if !Task.isCancelled { studio.files = items }
            }
            .sheet(isPresented: $studio.editing) { HomeStudioSheet(studio: studio, model: model) }
    }
}

private struct MovieTile: View {
    let item: MediaItem
    let client: HomesteadClient?
    let design: HomeDesign
    let palette: HomeLook?
    private var list: Bool { design.layout == "list" }
    private var ink: Color { palette?.color(\.ink) ?? .primary }
    @ViewBuilder var body: some View {
        if !list && palette == nil && design.showTitle != false && design.showYear != false &&
            design.showOverview != true && design.titleSize == nil {
            MediaPoster(item: item, client: client)
        } else {
            let caption = (item.category == .movies || item.category == .tv) ? MediaPoster.movieCaption(title: item.title, year: item.year)
                : (title: item.title, year: item.year)
            let layout = list ? AnyLayout(HStackLayout(spacing: 14)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 7))
            layout {
                PosterTile(title: "", subtitle: "", path: item.poster, symbol: item.category.symbol, client: client, artworkOnly: true)
                    .frame(width: list ? min(CGFloat(design.tileSize ?? 96), 140) : nil)
                VStack(alignment: .leading, spacing: 5) {
                    if design.showTitle != false {
                        Text(caption.title).font(.system(size: CGFloat(design.titleSize ?? 15), weight: .semibold))
                            .lineLimit(2, reservesSpace: !list)
                    }
                    if design.showYear != false && !caption.year.isEmpty {
                        Text(caption.year).font(.caption2).opacity(0.75)
                    }
                    if design.showOverview == true && !item.overview.isEmpty {
                        Text(item.overview).font(.caption).lineLimit(3).opacity(0.85)
                    }
                }.frame(maxWidth: .infinity, alignment: .leading).foregroundStyle(ink)
            }
            .padding(palette == nil ? 0 : 8)
            .background { if let palette { Color.clear.modifier(HomeSurface(look: palette)) } }
        }
    }
}

// Keep the trigger inside the lazy container, including horizontal carousels.
@MainActor @ViewBuilder
func libraryPage<Item: Identifiable, Card: View>(_ items: [Item], limit: Binding<Int>,
    batch: Int = 100, @ViewBuilder card: @escaping (Item) -> Card) -> some View {
    let end = limit.wrappedValue
    let more = items.count > end
    let next = min(items.count, end + batch)
    let trigger = more ? items[max(0, end - 12)].id : nil
    let advance = {
        if more && limit.wrappedValue == end { limit.wrappedValue = next }
    }
    ForEach(items.prefix(end)) { item in
        card(item).onAppear {
            if item.id == trigger { advance() }
        }
    }
    if more {
        ProgressView().controlSize(.small).accessibilityLabel("Loading more items")
            .id(end).onAppear(perform: advance)
    }
}
