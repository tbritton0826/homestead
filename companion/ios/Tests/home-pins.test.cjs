const test = require('node:test');
const assert = require('node:assert/strict');
const read = name => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'Homestead', name + '.swift'), 'utf8');

test('Watchlist and Requests are reachable from More, Search and Home', () => {
  for (const file of ['MoreLibrariesView', 'NativeSearchPage', 'HomePins']) {
    assert.match(read(file), /WatchlistPage\(client:/);
    assert.match(read(file), /RequestQueuePage\(client:/);
  }
  const search = read('NativeSearchPage');
  assert.match(search, /navigationDestination\(item: \$selectedShortcut\)/);
  assert.doesNotMatch(search, /GLOBAL SEARCH/);
  const watch = read('WatchlistPage');
  assert.match(watch, /"api\/watchlist"/);
  assert.match(watch, /"api\/watchlists\/named"/);
  assert.match(watch, /MediaDetails\(item: item/);
  assert.match(watch, /seen\.insert/);
});

test('Home preserves the account scope, privacy filters and deep links', () => {
  const home = read('HomePins');
  for (const guard of ['FamilyCatalog.allowed', 'InventoryCatalog.visible', 'AdultAccess.sections', 'PluginVisibility.concealed']) {
    assert.ok(home.includes(guard));
  }
  assert.match(read('CompanionModel'), /storageKey\(server: serverAddress, user: activeUserID.*homePins/);
  assert.match(home, /UserDefaults.standard.set\(ids, forKey: model.pinsKey\)/);
  assert.match(home, /initialSection: section/);
  assert.match(read('NativeInventoryViews'), /_section = State\(initialValue: initialSection\)/);
  assert.match(read('CompanionTabs'), /familySection = family; tab = 2/);
  assert.match(home, /visible.move\(fromOffsets:/);
});
