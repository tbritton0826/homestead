import Foundation

struct SessionResponse: Decodable {
    let ok: Bool
    let authEnabled: Bool
    let user: SessionUser?
}
struct SessionUser: Decodable { let id: String; var role: String?; var readOnly: Bool? }
struct BasicResponse: Decodable { let ok: Bool }
struct RecipesResponse: Decodable { let ok: Bool; let recipes: [Recipe] }
struct ServerFailure: Decodable { let message: String? }

struct Recipe: Decodable, Identifiable {
    let id: String
    let title: String
    let description: String?
    let category: String?
    let servings: String?
    let prepTime: String?
    let cookTime: String?
    let totalTime: String?
    let ingredients: [String]?
    let directions: [String]?
    let quickSteps: [QuickStep]?
    let notes: String?
    let appliance: String?
    let temperature: String?
    let image: String?
    let favorite: Bool?
    let sourceUrl: String?
    let categoryId: String?
    let entryType: String?
    let tags: [String]?
    let householdVisible: Bool?
    let readOnly: Bool?
    let canEdit: Bool?

    var sourceURL: URL? {
        guard let sourceUrl, let url = URL(string: sourceUrl),
              ["https", "http"].contains(url.scheme?.lowercased() ?? ""),
              url.host != nil else { return nil }
        return url
    }
}
struct QuickStep: Decodable { let text: String; let timerSeconds: Double? }

struct AppearancePreferences: Codable, Equatable, Sendable {
    enum Theme: String, Codable, CaseIterable { case system = "System", light = "Light", dark = "Dark" }
    enum Accent: String, Codable, CaseIterable { case blue = "Blue", teal = "Teal", green = "Green", purple = "Purple", pink = "Pink", orange = "Orange" }
    enum Surface: String, Codable, CaseIterable { case glass = "Glass", solid = "Solid" }
    var theme: Theme = .system
    var accent: Accent = .blue
    var surface: Surface = .glass
    static func storageKey(server: String, user: String) -> String {
        let identity = Data((server + "\n" + user).utf8).base64EncodedString()
        return "homestead.appearance." + identity
    }
}

struct RecipeMutationResponse: Decodable {
    let ok: Bool
    let recipe: Recipe?
    let message: String?
    let artworkWarning: String?
}

// The keys are shared with the web Home Studio. Missing values inherit.
struct HomeLook: Codable, Equatable, Sendable {
    var theme: String
    var base: String
    var panel: String
    var ink: String
    var accent: String
    var opacity: Int

    static func preset(_ name: String) -> HomeLook {
        switch name {
        case "Light": return HomeLook(theme: name, base: "#edf2f9", panel: "#ffffff", ink: "#172338", accent: "#3156c9", opacity: 94)
        case "Dark": return HomeLook(theme: name, base: "#08090d", panel: "#181b23", ink: "#f2f4fb", accent: "#b6a1ff", opacity: 96)
        case "Aurora": return HomeLook(theme: name, base: "#061227", panel: "#101c34", ink: "#efffff", accent: "#68efd3", opacity: 72)
        default: return HomeLook(theme: name == "Custom" ? name : "Default", base: "#101521", panel: "#1c2230", ink: "#f4f6ff", accent: "#9476ff", opacity: 90)
        }
    }
}

struct HomeDesign: Codable, Equatable, Sendable {
    var backdrop: String?
    var music: String?
    var look: HomeLook?
    var tileSize: Int?
    var spacing: Int?
    var layout: String?
    var showYear: Bool?
    var showTitle: Bool?
    var showOverview: Bool?
    var titleSize: Int?
    var grid: Bool?
    var recentFirst: Bool?
    var continueWatching: Bool?
    var recentlyAdded: Bool?
    var compactPins: Bool?
    var libraryStats: Bool?
    var recentActivity: Bool?
    var relatedItems: Bool?

    func over(_ parent: HomeDesign) -> HomeDesign {
        var result = parent
        result.backdrop = backdrop ?? parent.backdrop
        result.music = music ?? parent.music
        if let look { result.look = look.theme == "Custom" ? look : .preset(look.theme) }
        if let tileSize { result.tileSize = min(220, max(96, tileSize)) }
        if let spacing { result.spacing = min(32, max(6, spacing)) }
        if let layout, ["grid", "list", "carousel"].contains(layout) { result.layout = layout }
        if let titleSize { result.titleSize = min(24, max(12, titleSize)) }
        result.showYear = showYear ?? parent.showYear
        result.showTitle = showTitle ?? parent.showTitle
        result.showOverview = showOverview ?? parent.showOverview
        result.grid = grid ?? parent.grid
        result.recentFirst = recentFirst ?? parent.recentFirst
        result.continueWatching = continueWatching ?? parent.continueWatching
        result.recentlyAdded = recentlyAdded ?? parent.recentlyAdded
        result.compactPins = compactPins ?? parent.compactPins
        result.libraryStats = libraryStats ?? parent.libraryStats
        result.recentActivity = recentActivity ?? parent.recentActivity
        result.relatedItems = relatedItems ?? parent.relatedItems
        return result
    }
}

struct HomeStudioResponse: Decodable {
    struct Configuration: Decodable {
        struct Pages: Decodable {
            struct Page: Decodable { let homeStudio: HomeDesign? }
            enum CodingKeys: String, CodingKey { case home = "home:studio", movies = "movies:studio", tv = "tv:studio", books = "books:studio" }
            let tv: Page?
            let books: Page?
            let movies: Page?
            let home: Page?
        }
        let pages: Pages?
    }
    let ok: Bool
    let config: Configuration
    func design(for scope: String) -> HomeDesign {
        switch scope {
        case "movies": return movieDesign
        case "tv": return (config.pages?.tv?.homeStudio ?? HomeDesign()).over(HomeDesign())
        case "books": return (config.pages?.books?.homeStudio ?? HomeDesign()).over(HomeDesign())
        default: return design
        }
    }
    var movieDesign: HomeDesign { (config.pages?.movies?.homeStudio ?? HomeDesign()).over(HomeDesign()) }
    var design: HomeDesign { (config.pages?.home?.homeStudio ?? HomeDesign()).over(HomeDesign()) }
}
struct HomeStudioSave: Encodable {
    struct Values: Encodable { let homeStudio: HomeDesign }
    let bucket = "pages"
    var scopeId = "home:studio"
    let replace = true
    let values: Values
}
