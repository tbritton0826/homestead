import XCTest
@testable import HomesteadModels

final class AppearanceCollectionsTests: XCTestCase {
    private func value(_ json: String) throws -> IndexValue {
        try JSONDecoder().decode(IndexValue.self, from: Data(json.utf8))
    }
    func testLibraryStudioScopesAreIndependent() throws {
        let payload = ##"{"ok":true,"config":{"pages":{"tv:studio":{"homeStudio":{"layout":"list"}},"books:studio":{"homeStudio":{"layout":"carousel"}}}}}"##
        let response = try JSONDecoder().decode(HomeStudioResponse.self, from: Data(payload.utf8))
        XCTAssertEqual(response.design(for: "tv").layout, "list")
        XCTAssertEqual(response.design(for: "books").layout, "carousel")
        XCTAssertNil(response.design(for: "movies").layout)
        XCTAssertNil(response.design.layout)
    }

    func testMovieStudioScope() throws {
        let moviesJSON = ##"{"ok":true,"config":{"pages":{"movies:studio":{"homeStudio":{"layout":"list","showTitle":false,"showOverview":true,"showYear":true,"titleSize":17,"spacing":16}}}}}"##
        let response = try JSONDecoder().decode(HomeStudioResponse.self, from: Data(moviesJSON.utf8))
        XCTAssertNil(response.design.layout)
        let device = HomeDesign(layout: "carousel", showYear: false, titleSize: 42)
        let settings = device.over(response.movieDesign)
        XCTAssertEqual(settings.layout, "carousel")
        XCTAssertEqual(settings.showYear, false)
        XCTAssertEqual(settings.showTitle, false)
        XCTAssertEqual(settings.titleSize, 24)
        let patch = HomeStudioSave(scopeId: "movies:studio", values: .init(homeStudio: settings))
        let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(patch)) as? [String: Any]
        XCTAssertEqual(json?["scopeId"] as? String, "movies:studio")
    }

    func testHomeStudioAccountAndDeviceLayers() throws {
        let input = ##"{"ok":true,"config":{"pages":{"movies":{},"home:studio":{"homeStudio":{"look":{"theme":"Aurora","base":"#061227","panel":"#101c34","ink":"#efffff","accent":"#68efd3","opacity":72},"grid":true,"tileSize":178,"relatedItems":false,"music":"music:album/song.mp3"}}}}}"##
        let account = try JSONDecoder().decode(HomeStudioResponse.self, from: Data(input.utf8)).design
        XCTAssertEqual(account.look, HomeLook.preset("Aurora"))
        var device = HomeDesign()
        device.grid = false
        device.music = ""
        device.tileSize = 1000
        let preview = device.over(account)
        XCTAssertEqual(preview.tileSize, 220)
        XCTAssertEqual(preview.grid, false)
        XCTAssertEqual(preview.music, "")
        XCTAssertEqual(preview.relatedItems, false)
        XCTAssertEqual(HomeDesign().over(account), account)
        let patch = HomeStudioSave(values: .init(homeStudio: account))
        let encoded = try JSONSerialization.jsonObject(with: JSONEncoder().encode(patch)) as? [String:Any]
        XCTAssertEqual(encoded?["scopeId"] as? String, "home:studio")
        XCTAssertEqual(encoded?["bucket"] as? String, "pages")
        XCTAssertEqual(account.tileSize, 178)
        XCTAssertNil(HomeDesign().look)
    }

    func testAppearanceRoundTripAndAccountIsolation() throws {
        let preferences = AppearancePreferences(theme: .dark, accent: .purple, surface: .solid)
        XCTAssertEqual(try JSONDecoder().decode(AppearancePreferences.self, from: JSONEncoder().encode(preferences)), preferences)
        XCTAssertNotEqual(AppearancePreferences.storageKey(server: "http://server", user: "one"), AppearancePreferences.storageKey(server: "http://server", user: "two"))
        XCTAssertNotEqual(AppearancePreferences.storageKey(server: "http://server", user: "one"), AppearancePreferences.storageKey(server: "http://other", user: "one"))
        XCTAssertEqual(AppearancePreferences().theme, .system)
    }
    func testBannerUsesSavedOverrideAndMetadataCollection() throws {
        let root = try value(#"{"movies":{"m":{"id":"m","title":"Film","banner":"/media/local.jpg"}}}"#)
        let matches = try value(#"{"movies:m":{"artworkOverrides":{"banner":"https://image.tmdb.org/banner.jpg"},"collectionName":"Film Collection"}}"#)
        let item = try XCTUnwrap(MediaIndex(root: root, matches: matches).items.first)
        XCTAssertEqual(item.banner, "https://image.tmdb.org/banner.jpg")
        XCTAssertEqual(item.collectionNames, ["Film Collection"])
    }
    func testCustomOrderAndUnavailableReferencesCannotAuthorizeFiles() throws {
        let media = try MediaIndex(root: value(#"{"movies":{"a":{"id":"a","title":"One"},"b":{"id":"b","title":"Two"}}}"#)).items
        let custom = try value(#"[{"id":"saved","name":"Ordered","items":[{"library":"movies","sourceId":"a","order":2},{"library":"movies","sourceId":"b","order":1},{"library":"movies","sourceId":"private","sourcePath":"/secret.mp4","order":0}]},{"id":"denied","name":"Hidden","items":[{"library":"movies","sourceId":"private"}]}]"#).list
        let groups = SharedCollectionCatalog.build(media: media, custom: custom, seeds: [], orders: [], appearances: [])
        XCTAssertEqual(groups.count, 1)
        XCTAssertEqual(groups[0].items.map(\.id), ["movies:b", "movies:a"])
        XCTAssertTrue(groups[0].items.allSatisfy { $0.files.isEmpty })
    }
    func testStarWarsSuggestionMatchesVisibleTitlesAndRespectsDismissal() throws {
        let media = try MediaIndex(root: value(#"{"movies":{"a":{"id":"a","title":"Star Wars (1977)"},"b":{"id":"b","title":"Star Warsmith"}}}"#)).items
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Homestead/shared-collection-presets.json")
        let seeds = try JSONDecoder().decode([IndexValue].self, from: Data(contentsOf: url))
        let results = SharedCollectionCatalog.suggestions(media: media, seeds: seeds, saved: [], custom: [], dismissed: [])
        let group = try XCTUnwrap(results.first { $0.id == "star-wars" })
        XCTAssertEqual(group.items.map(\.id), ["movies:a"])
        XCTAssertTrue(SharedCollectionCatalog.suggestions(media: media, seeds: seeds, saved: [], custom: [], dismissed: ["star-wars"]).allSatisfy { $0.id != group.id })
        XCTAssertTrue(SharedCollectionCatalog.suggestions(media: media, seeds: seeds, saved: [group], custom: [], dismissed: []).allSatisfy { $0.id != group.id })
    }

    func testSmartExactMatchAndAppearanceOverride() throws {
        let media = try MediaIndex(root: value(#"{"tv":{"a":{"id":"a","title":"Arrow (2012)"},"b":{"id":"b","title":"Broken Arrow"}}}"#)).items
        let seeds = try value(#"[{"id":"arrowverse","name":"Arrowverse","exactTerms":["Arrow"]}]"#).list
        let appearances = try value(#"[{"collectionId":"arrowverse","name":"My Universe","poster":"/media/universe.jpg"}]"#).list
        let groups = SharedCollectionCatalog.build(media: media, custom: [], seeds: seeds, orders: [], appearances: appearances)
        XCTAssertEqual(groups.first?.items.map(\.id), ["tv:a"])
        XCTAssertEqual(groups.first?.title, "My Universe")
        XCTAssertEqual(groups.first?.poster, "/media/universe.jpg")
    }
}
