import SwiftUI

struct DetailStyle: Codable, Equatable {
    var poster = 120.0
    var overlap = 64.0
    var brightness = 1.0
    var opacity = 0.0
    var metadata = true
    var summary = true
    var compact = false
    var cards = 96.0
    var banner = true
}

struct DetailStudio: ViewModifier {
    @Environment(\.bannerAccount) private var account
    @Binding var style: DetailStyle
    let id: String
    var collection = false
    @State private var saved = DetailStyle()
    @State private var showing = false
    private var key: String? { account.map { $0 + ".details." + id } }
    func body(content: Content) -> some View {
        content
            .task(id: key) {
                saved = key.flatMap { UserDefaults.standard.data(forKey: $0) }
                    .flatMap { try? JSONDecoder().decode(DetailStyle.self, from: $0) } ?? DetailStyle()
                style = saved
            }
            .toolbar {
                if key != nil && !id.isEmpty {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { showing = true } label: { Image(systemName: "paintbrush") }
                            .accessibilityLabel("Detail Appearance Studio")
                    }
                }
            }
            .sheet(isPresented: $showing, onDismiss: { style = saved }) {
                NavigationStack {
                    Form {
                        Section("This account on this device") {
                            if collection {
                                Toggle("Show banner", isOn: $style.banner)
                                slider("Title card width", $style.cards, 80...200)
                            } else {
                                slider("Poster width", $style.poster, 80...160)
                                slider("Banner overlap", $style.overlap, 0...90)
                                Toggle("Show metadata", isOn: $style.metadata)
                                Toggle("Compact controls", isOn: $style.compact)
                            }
                            slider("Banner brightness", $style.brightness, 0.25...1.5, percent: true)
                            slider("Panel opacity", $style.opacity, 0...1, percent: true)
                            Toggle("Show description", isOn: $style.summary)
                        }
                        Button("Restore defaults") { style = DetailStyle() }
                    }.navigationTitle("Appearance Studio").navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { style = saved; showing = false } }
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Save") {
                                guard let key, let data = try? JSONEncoder().encode(style) else { return }
                                UserDefaults.standard.set(data, forKey: key)
                                saved = style
                                showing = false
                            }
                        }
                    }
                }.presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
            }
    }

    private func slider(_ name: String, _ binding: Binding<Double>, _ range: ClosedRange<Double>, percent: Bool = false) -> some View {
        VStack {
            HStack {
                Text(name)
                Spacer()
                Text(percent ? "\(Int((binding.wrappedValue * 100).rounded()))%" : "\(Int(binding.wrappedValue)) pt")
                    .foregroundStyle(.secondary).monospacedDigit()
            }
            Slider(value: binding, in: range, step: percent ? 0.05 : 2).accessibilityLabel(name)
        }
    }
}
