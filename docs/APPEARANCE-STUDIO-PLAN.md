# Homestead appearance overhaul

Planning draft for web, iPhone and iPad. Bundle with the local refresh optimizations after testing. Keep the current look as the built-in preset.

## First screen to review

Use Home as the preview surface. Start with a desktop side panel and an iOS sheet that can collapse to show the result. Keep the editor controls readable even if the preview becomes transparent.

- **Where** selects the whole app, a library, a page, a collection or a profile.
- **Save for** selects this device, my account or server defaults. Only an administrator can change server defaults.
- **Preview** shows unsaved changes immediately. Show the current value and its source beside each control. Include Undo, Cancel, Save and an individual Inherit action.
- **Reset** removes overrides only from the selected location and level. State what will change before applying a bulk reset.

## How settings combine

Resolve each setting independently. Begin with built-in defaults, then apply server, account and device values in order. Within each level apply general preferences before more specific ones. A device override belongs to one account on one server. Clearing a value reveals the next inherited value.

Example: choose blue for the account, three poster columns for Movies on the phone, and five on the tablet. A subsequent account color change reaches both devices without changing either grid. A device can also override its own color.

## Proposed editing sections

| Section | Controls |
| --- | --- |
| Colors and surfaces | Backgrounds, panels, cards, text, icons, buttons, outlines, gradients, per-surface opacity, blur, shadows and corner radius |
| Layout | Grid, list or carousel, adaptive or fixed columns, poster aspect and size, gaps, padding, typography, navigation and Home section order or visibility |
| Background media | Choose a still, animation, video or trailer and optional MP3. Preview fit, focal point, dimming, volume, looping and autoplay separately |
| Presets | Save, duplicate, rename, import, export and copy settings between the account's devices. Preview differences before applying |

## Implementation sequence

1. Agree on Home and editor layout, reference screenshots, controls and default values before styling other pages.
2. Extend web appearance schema v2 and the authenticated appearance routes. Current web code assigns device fields by name. Make the destination selectable per setting and migrate existing shared and device values without changing the rendered result. Keep legacy clients working.
3. Connect iOS to that schema. Preserve existing server/account UserDefaults for theme, accent, glass or solid surfaces and profile preferences. Keep a local last-known copy for offline use. Recheck permissions on account switches.
4. Apply shared controls to Home, media grids, collections and detail pages, then Family and remaining sections. Review readable text, accessibility sizes, touch targets and rotation on both phones and tablets.
5. Add media selection and presets. Resolve permitted media IDs on demand. Never embed credentials, private media, or absolute server paths in a preset. Use a still fallback when media is missing, access is revoked, motion is reduced, or autoplay is unavailable. Pause background media during playback and when the app leaves the foreground. Offer per-device cellular and power controls.
6. Recheck performance with background media disabled and enabled. Appearance edits must not reload library indexes or start a scanner. Compare cold and unchanged refreshes on the same device and connection.

## Before publishing the combined update

- Compile and test the iOS cache and appearance changes on Mac CI. Verify on iPhone and iPad with two accounts, separate device overrides and a server default.
- Verify unchanged index and metadata requests return 304 with empty bodies. Check a changed poster, book and permission change on the live test system.
- Compare web and mobile screenshots, confirm reset and rollback preserve other accounts, and verify no background audio overlaps a movie or trailer.
- Keep the update local until the combined push is requested.
