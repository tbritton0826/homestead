import SwiftUI
import AVFoundation
import Combine

private struct BannerAccountKey: EnvironmentKey {
    static let defaultValue: String? = nil
}
extension EnvironmentValues {
    var bannerAccount: String? {
        get { self[BannerAccountKey.self] }
        set { self[BannerAccountKey.self] = newValue }
    }
}

extension MediaItem {
    func bannerFile(music: Bool) -> ProfileMediaFile? {
        if let path = music ? themePath : trailerPath, path.hasPrefix("/") {
            return ProfileMediaFile(path: path, title: title, video: !music)
        }
        let pattern = music ? #"(?:^|[ /_.-])theme(?:[ _-]music)?\.(mp3|m4a|aac|wav|flac|ogg)$"#
                            : #"(?:^|[ /_.-])trailer(?:[ _.-]\d+)?\.(mp4|m4v|mov|webm)$"#
        return files.first { file in
            let url = URLComponents(string: file.path)
            let name = url?.queryItems?.first(where: { $0.name == "path" })?.value ?? url?.path ?? file.path
            return name.lowercased().range(of: pattern, options: .regularExpression) != nil
        }
    }
}

struct TitleBanner: View {
    let item: MediaItem
    let client: HomesteadClient?
    let brightness: Double
    let photo: UIImage?
    let poster: UIImage?
    @AppStorage private var mode: String
    @State private var loop = HomeLoop()
    @State private var failed = false
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(item: MediaItem, client: HomesteadClient?, photo: UIImage?, poster: UIImage?, key: String, brightness: Double = 1) {
        self.brightness = brightness
        self.item = item
        self.client = client
        self.photo = photo
        self.poster = poster
        _mode = AppStorage(wrappedValue: "default", key)
    }

    private var selected: ProfileMediaFile? {
        guard mode == "theme" || mode == "trailer" else { return nil }
        return item.bannerFile(music: mode == "theme")
    }
    private func start() {
        guard let selected, let client else { return }
        loop.start(selected, client: client, muted: mode == "trailer")
        failed = loop.player == nil
    }

    var body: some View {
        VStack(alignment: .trailing, spacing: 8) {
            HStack {
                if mode == "theme" || mode == "trailer" {
                    if selected == nil || failed {
                        Text("Media unavailable").font(.caption).foregroundStyle(.secondary)
                    } else {
                        Button {
                            if loop.playing { loop.stop() } else { start() }
                        } label: {
                            Label(loop.playing ? "Stop" : "Play", systemImage: loop.playing ? "stop.fill" : "play.fill")
                        }
                    }
                }
                Spacer()
                Menu {
                    Picker("Banner on this device", selection: $mode) {
                        Text("Default").tag("default")
                        Text("Static photo").tag("photo")
                        Text("Theme music").tag("theme")
                        Text("Trailer").tag("trailer")
                    }
                } label: { Label("Banner", systemImage: "photo.on.rectangle") }
            }.frame(minHeight: 44)
            if photo != nil || (mode != "default" && poster != nil) || mode == "trailer" {
                GeometryReader { geometry in
                    ZStack {
                        if let image = photo ?? poster {
                            Image(uiImage: image).resizable().scaledToFill()
                        }
                        if mode == "trailer", let player = loop.player {
                            HomeMovieLayer(player: player)
                        }
                    }.frame(width: geometry.size.width, height: geometry.size.height).clipped()
                }.aspectRatio(16 / 9, contentMode: .fit)
                    .brightness(brightness - 1)
                    .clipShape(RoundedRectangle(cornerRadius: 20)).accessibilityHidden(true)
            }
        }
        .task(id: mode) {
            loop.stop()
            failed = false
            if mode == "trailer", !reduceMotion, phase == .active { start() }
        }
        .task(id: loop.player.map { ObjectIdentifier($0) }) {
            guard let player = loop.player else { return }
            for await status in player.publisher(for: \.status).values {
                if Task.isCancelled || player !== loop.player { return }
                if status == .failed {
                    loop.stop()
                    failed = true
                    return
                }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemFailedToPlayToEndTime)) { event in
            if let file = event.object as? AVPlayerItem, file === loop.player?.currentItem {
                loop.stop()
                failed = true
            }
        }
        .onDisappear { loop.stop() }
        .onChange(of: phase) { _, value in if value != .active { loop.stop() } }
    }
}
