> Work in Progress! The following might change at any moment.

## Project Structure Overview

**Single-file architecture.** The whole card lives in `hass-spatial-lights-card.js` at the root of this repository. It's a Web Component that extends `HTMLElement` (`class SpatialLightColorCard`), plus a sibling editor (`class SpatialLightColorCardEditor`).

> ℹ️ Anchors below are **function/identifier names** rather than line numbers — line numbers drift constantly. Use `grep -n` to jump to a name (e.g. `grep -n '_renderAll' hass-spatial-lights-card.js`).

**Key concepts:**
- `setConfig(config)` — Lovelace contract; first folds per-light settings written under `entities:` back into the legacy per-entity maps (`unpackEntities`, §0), then normalizes config and re-renders if `hass` is set.
- The EDITOR's model (`SpatialLightColorCardEditor`'s `this._config`) is always the flat, legacy shape: its `setConfig` unpacks on the way in and `_fireConfigChanged` packs on the way out (§0). Every other line of both classes, and every map name in the rest of this file, is the legacy shape.
- `set hass(hass)` — Lovelace contract; diffs `prev.states` vs `next.states` over `_watchedEntityIds()` (the lights, canvas-element entities, the adaptive-lighting switch and the wall door sensors) in `_isRelevantHassChange`, and runs `updateLights()` only when something relevant changed. A hass object with the SAME `states` object (HA also replaces hass for themes, the user, panels and the registries) is irrelevant without a lookup. The id list is memoized on the identities of `_config`, `entities`, `canvas_elements`, `glow_walls` and the switch id; the card replaces those arrays whenever it edits them, so a new path that edits one IN PLACE must clear `this._watched`. An irrelevant change re-checks the `ha-icon`s only while `_iconsSettled` is false (§3). First call goes through `_renderAll()`. Every later call is HELD while the card is DETACHED (`_holdHassWhileUnseen`, its first statement): `_hass` still becomes the newest object, `prev` for the next applied update is the last hass the DOM showed (`_hassShown`), and exactly one catch-up runs on reconnect or at HA's next assignment (§8f). A card in a hidden tab is NOT held.
- **Never enumerate `hass.states` in the card** (`Object.keys/values/entries`, `for…in`; the editor may). Kiosk Satellite's "Filter dashboard updates" treats a card that does as reading every entity and stops filtering the whole view, so a wall tablet then processes every state change in the house. Walk `hass.entities` (the display registry) and look ids up in `hass.states` instead, as `_loadZigbeeGroups` and `findAdaptiveSwitches` do.
- `_renderAll()` — destructive: writes the whole `shadowRoot.innerHTML`, caches element refs, calls `_attachEventListeners()`. Calls `_cancelActiveInteractions()` first so an in-flight gesture commits its pending value before the DOM is wiped.
- `updateLights()` — non-destructive: walks each `.light` and re-applies classes / styles (color, on/off, selected, unavailable) to the markers whose state OBJECT or selected flag changed since they were last painted (`_markerPaint`, see §3). Every other marker already shows exactly that. Drives `_updateControlValues`, `_refreshColorPresets`, `_requestLightFieldDraw` (the light field, §8), `_repositionLabels`.

---

## 0. Config shape: per-light settings under `entities:`

**Two forms, one model.** Since v1.59.0 a light's settings can sit under its own `entities:` entry
(Home Assistant's entities-card convention) instead of in eleven top-level maps keyed by its id:

```yaml
entities:                              entities:
  - light.kitchen                        - light.kitchen
  - entity: light.hall                   - light.hall
    position: {x: 40, y: 20}           positions:
    icon_rotation: 180                   light.hall: {x: 40, y: 20}
    lumens: 2850                       icon_rotation_overrides:
                                         light.hall: 180
                                       lumens_overrides:
                                         light.hall: 2850
```

The CARD reads both forms, forever, and mixes of them. The EDITOR always saves the grouped one, so
a card written the old way is converted the first time its YAML is saved after a change in the
visual editor. Neither class's internals know the grouped form exists: it lives entirely in two
pure statics on `SpatialLightColorCard`, and everything else sees a legacy config.

**The mapping is `SpatialLightColorCard.ENTITY_SETTING_KEYS`**, `[short key, legacy map]` pairs, in
the order the editor writes the keys:

| short key | legacy map | | short key | legacy map |
|---|---|---|---|---|
| `position` | `positions` | | `glow` | `glow_overrides` |
| `size` | `size_overrides` | | `color` | `color_overrides` |
| `label` | `label_overrides` | | `lumens` | `lumens_overrides` |
| `icon_only` | `icon_only_overrides` | | `group_exempt` | `group_exempt_overrides` |
| `icon_rotation` | `icon_rotation_overrides` | | `style` | `style_overrides` |
| `icon_mirror` | `icon_mirror_overrides` | | | |

The value under a short key is exactly what the legacy map holds for that id, VERBATIM. The statics
move values and never interpret them (a `size: '40'` stays a string); the normalizers in setConfig
run afterwards, as they always did. That is what keeps the two forms losslessly convertible. These
eleven are every per-entity map setConfig reads; ids also appear in `default_entity`,
`default_selection` (§4b), `effect_presets[].lights`, `glow_walls[].entity`, `canvas_elements[].entity` and
`adaptive_lighting.switch`, but those are lists or single ids, not maps keyed by id, and stay where
they are.

**The seam: `unpackEntities(config, extras = null, unnamed = null)` and `packEntities(config, extras =
null, unnamed = null)`.** Both return a NEW config and never write their arguments (HA deep-freezes
the config, §8c-i). Three call sites, and only three:

- **Card `setConfig`, first statement.** `config = SpatialLightColorCard.unpackEntities(config)`
  runs before the entities check, so the normalizers, `_config`, the memo keys (`_watched`,
  `_projectsMemo`), `_wallGeomVersion` and `_floatingPosKey` (which hashes the entity list) all see
  exactly what the same config written the old way gives. A legacy config passes through
  unchanged except that an empty map is left out (rule 7 below), which setConfig reads as absent
  anyway, so its `_config` is deep-equal to v1.58.0's; maps unpack did not touch even keep their
  reference.
- **Editor `setConfig`, first statement, BEFORE the `_configFromEditor` early return.**
  `this._config = JSON.parse(JSON.stringify(SpatialLightColorCard.unpackEntities(config, extras, unnamed)))`
  on both paths. The echo path is the one that matters: HA hands the editor back exactly what
  `_fireConfigChanged` emitted, which is now the GROUPED form, and every writer in the editor
  addresses the legacy maps (`this._config.positions[id] = ...`, `ENTITY_KEYED_OVERRIDES`,
  `_pruneEntityKeys`). Keep the raw config there and they write into maps that no longer hold the
  light. **The editor's `this._config` is always flat; never assign an incoming config to it
  without unpacking.**
- **Editor `_fireConfigChanged`, after its existing clone, flag strip and `effect_presets`
  cleanup**: `const config = SpatialLightColorCard.packEntities(flat, this._entityExtras,
  this._unnamedEntries)` is what is dispatched. It is the file's only `new CustomEvent('config-changed'`; a new emit path must go
  through it, or it saves the flat form (and the next save converts it anyway). No field writer
  in the editor changed for this feature, and none needs to know the grouped form exists.

**Unpack rules** (`unpackEntities`):

1. `entities` becomes the plain id list, order and duplicates exactly as written: each occurrence
   is a marker, and dropping one would change the pixels.
2. Each short key on an entry lands in its legacy map under the entry's id. **The entry wins** over
   the same id in a top-level map; other ids in that map survive. Entries are applied in list
   order, so with a repeated id the LATER entry wins a key both set.
3. `null` is a value (YAML `label:` with nothing after it), is moved, and wins. `undefined` counts
   as absent.
4. Only plain objects are unpacked. A bare id, and whatever junk v1.58.0 accepted in `entities`
   (null, numbers, `''`, arrays), passes through exactly as it was, so a legacy config's
   `entities` comes out as it went in.
5. An object with no usable `entity` (`_isEntityId`: a non-blank string) names no light, so it is
   left out of `entities` and none of its keys is merged: the card draws nothing for it, the way an
   invalid string id renders nothing. When the caller passes `unnamed` (an array), the entry is
   pushed onto it whole, in list order. The editor does, because such an entry is still the
   user's YAML: a typo (`entitiy:`, `entity_id:`) carrying every setting of a light, an HA
   `{type: divider}` row. The first build of this feature dropped them in the editor as well, so
   the first save deleted the entry and every setting under it, where v1.58.0's editor had kept
   them verbatim (review finding).
6. Unknown keys on an entry are not the card's business and are ignored. When the caller passes
   `extras` they are collected into it as `{id: {key: value}}` (later entry wins, as in rule 2).
7. A legacy map that is an empty object with nothing merged into it is LEFT OUT. setConfig reads an
   absent map and `{}` identically, and pack never writes one, so this is what keeps the round trip
   strict (below). A top-level value that is not an object is replaced by the merged entries when
   there are any (setConfig ignored it anyway) and left as it is otherwise.

**Pack rules** (`packEntities`, what the editor saves):

1. Each id in `entities` with settings becomes `{entity, ...}`, keys in `ENTITY_SETTING_KEYS` order
   whatever order the maps were in, then that id's extras. An id with none stays a bare string.
2. **Duplicates: the settings ride the FIRST occurrence; later ones stay bare.** Never dedupe --
   real cards do list an id twice, and every occurrence is a marker.
3. **Orphans stay top-level.** A map key that is not an id in `entities` stays in its legacy map
   unchanged: a light removed by hand, or a key that names no light at all (a canvas element's id in
   `style_overrides`, say; canvas elements carry their own `position` and `style`, and the card only
   reads these maps by entity id). Pack does not need to know which: whatever is not a listed id
   stays where it was. Nothing is ever dropped.
4. **Every empty legacy map is omitted**, not only the ones pack emptied. Otherwise clearing a
   light's last label in the editor would leave `label_overrides: {}` at the top of a grouped
   config. (Pack does not clean a value INSIDE an entry. An empty `glow: {}` on a light's entry
   used to come from the editor's per-light Shape, Custom shape, Direction and Intensity rows,
   which deleted their key on clear and left the emptied object behind. Since v1.60.0 those
   four clears go through `pruneGlowOverride(entity)` in `_attachEditorListeners`, which
   deletes the light's override once it holds nothing; a `{}` typed by hand is still saved as
   typed, and the normalizer ignores it.)
5. A legacy map that is not an object is left as it is. A blank or non-string id is never grouped,
   since unpack would drop the entry.
6. Extras are deep-cloned, go after the known keys, and can neither rename the entry (`entity`) nor
   shadow a known short key; `undefined` ones are skipped.
7. `unnamed`, when given, is appended VERBATIM (deep-cloned) at the END of `entities`. The card
   skips those entries again, so no marker moves, and the round trip is stable: the next unpack
   collects them in the same order. Their position relative to the lights is not kept; it cannot
   be, since the flat list the editor's writers reorder, add to and remove from has no slot for
   an entry that names no light.

**Invariants**, all strict: `unpack(pack(unpack(X)))` deep-equals `unpack(X)` for every config X,
and `pack(unpack(G, ex), ex)` deep-equals G, entry key order and extras included, for every G the
editor itself produced. The one difference that is not observable: for a packed config, orphan
keys come first inside the merged maps, so `_config`'s map key ORDER can differ from the legacy
form's. Render order comes from `entities`, and nothing but the normalizers iterates those maps.

**Unknown keys survive the editor: `_entityExtras`.** A flat model has nowhere to keep `name:` or
`icon:` on an entry (keys the entities card uses and this card ignores), so the editor keeps them
beside it, `{id: {key: value}}`, rebuilt by `setConfig` on both paths and handed to pack. They are
per-entity state like the override maps: `_pruneEntityKeys` deletes a removed light's extras, and
`_entityStateSnapshot` / `_applyEntityStateSnapshot` carry them, so undo and Cancel bring them back.

**Entries that name no light survive it too: `_unnamedEntries`.** The array unpack's `unnamed`
collected, rebuilt by `setConfig` on both paths and handed to pack. Nothing in the editor reads or
writes it, and no snapshot needs it: no editor action can change those entries, and every echo
re-collects them from what was just emitted.

**A NEW per-entity map goes into `ENTITY_SETTING_KEYS`**, which both statics read, as well as into
setConfig and `SpatialLightColorCardEditor.ENTITY_KEYED_OVERRIDES` (§8c-i). Left out of the table,
nothing fails loudly: pack leaves the new map at the top level of every saved card while the other
eleven move under the lights, and a short key for it written under a light is an unknown key -- the
card ignores it, and the editor re-emits it as an extra next to the top-level value its own field
writes, so the YAML ends up holding two values for one setting and only the top-level one does
anything. `.harness/entities-grouped.test.js` catches it if the map is named like the others: S3
fails when the table and `ENTITY_KEYED_OVERRIDES` disagree, and S4 fails when setConfig reads a
`positions` or `*_overrides` map the test's own SHORT/LEGACY lists do not have (update those too).
A per-entity map with any other name is invisible to S4.

**What else changed with it.** `getStubConfig` no longer emits `positions: {}` or the six empty
`*_overrides` maps it used to (a card saved straight from the picker would otherwise keep seven
empty blocks the editor never writes; it normalizes exactly as before). Since v1.60.0 it emits
`light_field: { enabled: true }` as well, so a card fresh from the picker projects light (the
documented one-liner) instead of drawing none. The forced-on glow hint in
the editor says `enabled: true in its glow settings` rather than naming `glow_overrides`, so it
reads right in both forms.

**The old YAML export is gone (v1.60.0).** `_generateYAML`, its hidden modal (`_renderYamlModal`,
`#yamlModal`, `#closeModal`, `_yamlModalOpen`) and their CSS were deleted: nothing had opened that
window since upstream, and its output was stale (no glow, no per-entity glow, no rotation, no
effect presets). It still RAN on every full render, though, because `_renderAll` filled the hidden
modal, so a throw in it was a card that drew but never bound its listeners. Two such throws were
reachable: its `color_overrides` loop read `val.state_on` off a null value (YAML `color:` with
nothing after it, fixed in v1.59.0 by skipping null), and a canvas element with a non-string `id`
(YAML `id: 5`) still made it throw in v1.59.0, leaving a card that drew and ignored every tap.
Both are moot now. A null colour still draws exactly what no colour draws, as every colour reader
(`_resolveEntityColor`, `_explicitOffColor`, the editor's fields) already skipped it. HA's own code
editor round-trips the config; a future export would have to go through `packEntities`.

**Rollback is one-way.** v1.58.0's setConfig accepts a grouped config, but it can throw an uncaught
TypeError (`entity.split is not a function`, `_isSelectableEntity`: `_roomLights` on a `room_tap`
card at load, or a band / Select all on any card), and its markup only
renders ids that are in `hass.states`, so every light written as `{entity: ...}` drops off the plan,
and its settings, which the editor's save moved out of the legacy maps, are not read. Measured: a
card whose entries are all objects shows 0 markers, one with three bare duplicates shows only those
three, and `positions` gains a single key `'[object Object]'`. The same holds for a v1.58.0 build
still CACHED on another device (a wall tablet, a second browser): the Lovelace config is shared, the
JS is per client, so the first visual-editor save from a v1.59.0 browser breaks every client that has
not reloaded yet. The release notes therefore ask for a reload of every device before that first
save. A two-step rollout (read both forms in one release, flip the editor in the next) would avoid
it and was not chosen: the owner locked "the editor always saves the grouped form" for v1.59.0.

`.harness/entities-grouped.test.js [card.js] [baseline.js]` pins all of it on the shipped file
(synthetic ids only): the mapping against setConfig and the editor (S1-S5), unpack (U1-U12, U12
the `unnamed` collector), pack (P1-P7, P7 writing `unnamed` back), the round trips over a corpus
plus 550 seeded fuzz configs (R1-R4, R4 losing no unnamed entry), the card's `_config`, wall hash
and panel key for legacy, grouped and mixed forms, that a null colour is read as no colour (C7;
its `_generateYAML` half runs only against a build that still has the export),
and with a v1.58.0 baseline every legacy config against the baseline's (C1-C7), and the editor's
two setConfig paths, the conversion on first save, the echo, the writers, extras,
prune/undo/Cancel, and that an entry naming no light rides every save (E1-E9). Harness pages that read
a per-entity map or `entities` off the editor's emitted config (`config-changed`'s `detail.config`)
must read it through `unpackEntities`, which changes nothing a legacy reader needs, or they read
maps the grouped form no longer has.

---

## 1. Control Panel Rendering

**Renderers:** `_renderControlsFloating(visible, controlContext)` and `_renderControlsBelow(controlContext)`. Both emit, in this order: the colour bars (`_colorBarsHTML`), the switch-only segment (`_renderSwitchOnly()`, §7a; hidden unless the container carries `switch-only-mode`) and the `.presets-row`. The floating one puts the grip (`.cf-grip`, §7) first and, with `room_tap`, the room caption (`.cf-room`, §4a) after it. `updateLights` never re-renders the panel: capability shaping, switch-only mode and the presets are class toggles and `innerHTML` swaps on the existing elements (§7a, §7b).

**The bars (`_colorBarsHTML(avgState, tempRange)`)** are four `<input type="range" class="color-bar-input ...">`, each in its own `.color-bar-slot`, inside `.color-bars`:

- `brightnessSlider`, `BRIGHTNESS_MIN` (1) to 255, first in the DOM. Its slot and input carry `.vertical`, which stands it upright on the left (§7).
- then a `.color-bar-col` holding `hueSlider` (0-359), `tintSlider` (0-100: 0 is the vivid end, 100 is white, so saturation is `100 - tint`) and `temperatureSlider` (`tempRange.min..max`).

There is no preview swatch and there are no separate brightness or temperature sliders: the brightness TRACK is the preview, painted through `--bar-preview` from `dimPreviewRGB` of the selection's colour, or of `WHITE_RGB` when it has none (§7). The ids are the JS contract and the classes (`slot-brightness` / `slot-hue` / `slot-tint` / `slot-temp`, `.vertical`) are the CSS one; no id appears in a selector. With no colour in the selection the HUE thumb still starts at the picker's default `[255,165,0]`; that is only where the thumb waits, and the brightness track does not use it.

**`.presets-row`** = power toggle (`_renderPowerToggle(controlContext)`, gated by `show_power_button`) + `.power-separator` + `.presets-area`. Two classes, both set at render and kept in sync by `_refreshColorPresets`:

- `.has-presets`. Without it the separator and the empty presets area are `display: none`, leaving just the toggle.
- `.is-empty` (since v1.60.0): no presets AND no power toggle. It is `display: none`, because a 0px row is still a flex item and cost the panel one gap. A JS class, not `:has()`, which needs Safari 15.4. In switch-only mode the toggle is hidden with the bars, so the CSS also hides `.presets-row:not(.has-presets)` there.

**Power toggle:** `<button class="power-toggle" id="powerToggle">` at the start of `.presets-row`, under the bars, so it costs the bars no width. `_getPowerState(controlled)` classifies the available light/switch/input_boolean subset as `on` / `off` / `mixed` / `none` (→ disabled); `_updatePowerToggle` syncs class, `aria-pressed` (`mixed` for partial) and the label from `_updateControlValues`. Click calls `_toggleSelection(_getControlledEntities())` — the same any-off → all-on rule as the Space key.

**Layout:**
- **One layout at every width.** Both panels are flex columns (`gap: 12px`, `align-items: stretch`): bars, segment, presets row. `.controls-below` is `display: none` until `.visible`. There is no desktop grid and no `@media (min-width: 769px)` rule; both went with the wheel.
- **The bars are a flex ROW** with `align-items: stretch`, which is what makes the upright brightness slot exactly as tall as the column beside it (§7). `.color-bars.flat` (fewer than three bars, §7b) turns the row into a column.
- **Phones (`@media (max-width: 768px)`) only reorder and centre.** `.color-bars` gets order 1 and full width; `.presets-row` order 2, `flex: 0 1 auto`, `align-self: center`, `justify-content: center`; `.presets-area` drops its `-4px` desktop offset and centres; `.controls-below.visible` restates its column; markers are capped at 50px (`--light-size`). The row used to carry `max-width: calc(100% - 140px)`, room for the 128px wheel beside it. The wheel went and the cap stayed: at 375px with `controls_below` that cap left the row 195 of 335px and the panel 72-108px taller (measured before v1.60.0 removed it). The query asks about the VIEWPORT, so it also matches a 768px tablet; nothing in it may size the floating panel (§7, "The panel's width is a question about the CARD").
- **Narrow cards** are `@container sle-card (max-width: 380px)` and `(max-width: 260px)`: they shrink the floating panel's padding, gaps and `--bar-slot-pad` and let its presets row wrap. They sit AFTER the media query on purpose (§7).
- **`.controls-floating.tight`** (set by `_fitFloatingControls`, §7) trims only the vertical padding (to 8px) and the gap (to 7px).
- **Floating vs below:** `controls_below: true` (default) puts the panel after the canvas, in flow. Otherwise it is absolutely positioned inside `#canvas` at `width: min(420px, calc(100% - 20px))`, its height capped by `CF_VIEWPORT_INSET`, and it tracks the selection (§7).

**Bar gesture (`_bindSliderGesture(el)`, all four bars):** One pointer owns a bar; a second pointerdown is ignored. Pointerdown captures and immediately calls `_applyPointerValue(el, clientX, clientY)`, which MEASURES the bar's box and reads `clientY` up from the bottom on the upright bar, `clientX` on the others. Pointermove follows the finger. Once the pointer has moved 6px, movement mostly ACROSS the bar (whichever way the bar runs) puts the value back and ends the gesture; the bars are `touch-action: none`, so this is a revert, not a scroll hand-off (§7). Pointerup (and pointercancel) commits: `_handleBrightnessChange()` / `_handleTemperatureChange()`, or `_applyColorWheelSelection` for hue and tint. `this._activeSliderGesture` (`'brightness'` / `'temperature'` / `'color'`) makes `_updateControlValues` leave that bar alone while the finger is down. Keyboard `change` events commit through `_scheduleSliderCommit` (150 ms trailing debounce).

**Service-call throttling:** Live drags on the hue or tint bar go through `_applyColorWheelSelectionLive` (leading + trailing throttle, `LIVE_APPLY_INTERVAL` 150 ms, ~7 calls/sec). The release commit calls `_cancelLiveWheelThrottle()` first, so a stale trailing colour never lands after the final one, and skips the send when the last live apply already sent that exact colour (`_lastLiveWheelRgb`). Brightness and temperature send nothing until release. The method names still say "wheel"; they serve the bars now.

**Theming:** `_themeTokens()` emits the `:host` CSS custom properties per `theme_mode` (`auto` maps HA theme variables with the original dark palette as fallbacks and derives elevation surfaces via `color-mix`; `dark`/`light` are fixed palettes), then appends user `theme.*` overrides. In auto mode without a `card_background` override, the `ha-card` background is NOT overridden so native theme styling (incl. glass backdrop-filter) applies. Components are meant to consume tokens only. Known exceptions, all from upstream: the effect, script and adaptive buttons' `rgba(255,255,255,…)` rings and icons, the preset separators, and the power toggle's `.on` text (`#fff`). They read poorly under `theme_mode: light`; the switch-only segment (§7a) shows the token-based way.

**Visual updates:**
- `_updateSliderVisual(el)` — sets `--slider-percent` / `--slider-ratio` from `value`/`min`/`max`.
- `_updateControlValues(controlContext)` — full sync to averaged state, plus capability SHAPING via `_getControlCapabilities()`: `.hide-brightness`/`.hide-rgb`/`.hide-temp`/`.hide-col`/`.flat` on `.color-bars`, `.vertical` on the brightness input and its slot, `disabled` on the two gated bars, `.no-rgb-support`/`.no-temp-support`/`.no-brightness-support` on the controls container (those still only dim PRESETS). The temperature bar's warm-to-cool gradient is a static CSS background — it's a visual affordance, not a precise color readout.

---

## 2. Color Presets & Live Colors

**Flow:** `_renderPresetsContent()` → `_renderColorPresets()` + (separator) + `_renderTemperaturePresets()` + `_renderEffectPresets()`.

**Color presets (`_renderColorPresets`):**
1. `_getLiveColors()` walks `state === 'on'` entities, filters by `color_mode` ∈ `RGB_COLOR_MODES`, deduplicates with `_rgbDistance() < COLOR_TOLERANCE` (constants on the class). `_renderColorPresets` returns `''` before this walk when there are no `color_presets` and `show_live_colors` is off, the only thing it could return then.
2. Filters live colors against config presets so config wins on collision.
3. Each preset is a focusable `<div role="button" tabindex="0">` carrying `data-preset-color`, optionally `data-preset-rgb`, and `data-preset-entities`.

**Active state:** `_getActivePresetColor()` returns the unique RGB shared by all controlled lights (within tolerance), or null. The preset whose RGB matches gets `.active`.

**Temperature presets (`_renderTemperaturePresets`):** Only emitted if `show_live_colors: true`. `_getLiveTemperatures()` groups lights with `color_mode === 'color_temp'` by ±`TEMP_TOLERANCE` Kelvin. The swatch is `_kelvinToRgb(kelvin)` (Tanner Helland, clamped to 1000-40000 K).

**Separator:** A 1×20 px div between RGB and temp presets. `_updateSeparatorVisibility()` checks via `getBoundingClientRect()` whether the previous color preset and the next temp preset are on the same row, and hides the separator otherwise.

**Preset interaction:** `_bindPresetHighlight(el)` and `_bindPresetHandlers()`. Mouse hover highlights matching lights via `pointerenter`/`pointerleave`; touch uses a 300 ms long-press to highlight, then clears on `pointerup`. Click applies via `_applyColorWheelSelection(rgb)` / `_applyTemperaturePreset(kelvin)` / `_applyEffectPreset(effect)` / `_applyAdaptiveLighting()`. Keyboard Enter/Space activates from `_handleKeyDown` → `composedPath()` lookup.

**Adaptive Lighting toggle:** opt-in (`adaptive_lighting: true` / `{enabled: true}`). `_renderAdaptivePreset()` emits one extra `.effect-preset.adaptive-preset` button in the effect block when `_getAdaptiveLightingContext()` resolves a main switch of the basnijholt/adaptive-lighting integration (config `adaptive_lighting.switch`, else auto-detect via `findAdaptiveSwitches` — cached in `_alSwitchCache`, invalidated in `setConfig`). Active (`_isAdaptiveActive`) = switch on + every target in the switch's `configuration.lights` attribute and absent from its `manual_control` attribute. `_applyAdaptiveLighting()` toggles: inactive → `adaptive_lighting.set_manual_control` (`manual_control: false`, managed lights only) then `adaptive_lighting.apply` on the selected-or-all `light.*` targets; active → `set_manual_control` with `manual_control: true` (pause). `_isRelevantHassChange` also watches the resolved switch (`_alSwitchId`).

---

## 3. Light Rendering

**`_renderLightsHTML()`** maps over `_config.entities`, renders each as:

```html
<div class="light {state} {selected} {iconOnly} {unavailable}"
     style="left:Px%; top:Px%; ..."
     data-entity="..." tabindex="0" role="button"
     aria-label="..." aria-pressed="..." aria-disabled="...">
  <div class="light-halo" aria-hidden="true"></div>?  <!-- icon-only / minimal-ui, unless the field is live AND (paints this light OR light_field.enabled: true) (§8) -->
  <ha-icon ...>?                              <!-- if icons -->
  <div class="light-label">...</div>
  <div class="light-status-badge">?</div>?    <!-- if unavailable -->
</div>
```

**`updateLights()`** does in-place sync without rebuilding the DOM: state class, color, selection, and the `unavailable` class + badge are added/removed lazily.

**A marker is repainted only when its state object or its selected flag changed.** `_markerPaint` is
a WeakMap from marker element to the `{st, selected}` pair it was last painted with. Everything the
marker body writes is a pure function of three inputs: the HA state object (immutable, so a change is
a new object), the selected flag and the config. Config only changes through `setConfig`, which
re-renders, so every marker starts with no entry. A state update repaints the one marker that changed
and a tap the two whose flag flipped, instead of all of them on a ~60-light plan (~0.13 ms per marker
at a 6x CPU throttle, ~7.7 ms per pass). This is sound only while nothing outside `updateLights`
writes a marker's classes, inline styles, aria attributes or badge (grep-verified). A new path that
does must drop that marker's entry (`this._markerPaint.delete(el)`), or the next pass treats it as
already painted. (The uncalled `_rerenderLightsForDisplayMode` was such a path; it was deleted in
v1.60.0.)
`_renderAll` must keep building fresh markers on every config change; if it ever starts reusing
`.light` elements across a config change, it has to reset `_markerPaint`.

**Icons are re-checked only until they have rendered** (`_iconsSettled`). HA calls `set hass` for
every state change in the house, and re-walking ~60 settled `ha-icon`s on each one was most of an
irrelevant update's cost (~1.1 of ~1.3 ms at 6x). `_refreshEntityIcons` records the result of each
full check: true once every `ha-icon[data-icon]` has an SVG, or when there are none. The hass paths
(the irrelevant branch of `set hass`, and `updateLights`) skip it while that holds. The latch only
describes the DOM because every path that puts such an icon there runs a full check afterwards:
`_renderAll` (markers, the power toggle, the switch-only segment) and its rAF recovery ticks, and
`_forceIconRerender`. `iron-iconset-added` and the tab becoming visible also run one. A new path that
inserts one must do the same. Two consequences: an icon that loses its SVG with none of those events
(never observed) stays blank until one happens, and settled icons keep the `hass` expando from the
last full check rather than the newest hass (HA's `ha-icon` has no `hass` property, so that expando
only holds one old hass object in memory).

**Color resolution:** `_resolveEntityColor(id, isOn, attributes)` consults `color_overrides`, then domain-specific defaults (`switch_on_color`/`switch_off_color`, `binary_sensor_*_color`, `scene_color`), then `attributes.rgb_color`, and falls through to `_colorlessColor(id)`: white (`rgb(255, 255, 255)`, from `WHITE_RGB`) for a `light.*`, `'#ffa500'` for any other domain that can be on without a colour (fan, automation, humidifier, an old-style group), where it means "active" rather than a colour of light. Lights were orange too until v1.60.0. The same helper is the fallback in the light field's emitter loop (`_renderLightField`) and for the wall editor's light dots, when a colour does not parse, and the stylesheet's `var(--light-color, ...)` fallbacks (icon-only `.on::before`, the selected icon-only and minimal-ui rings) say `rgb(255, 255, 255)` to match. `_colorBarsHTML`'s hue-thumb seed `[255,165,0]` is deliberately left alone: it is where the hue thumb waits, not a light's colour. One look this leaves as it was: in the standard marker style the icon is always `.light-icon-mdi`'s `rgba(255,255,255,0.92)` whatever the marker's colour, so on a white marker -- every colourless light since v1.60.0, and every colour bulb set to white or a cool white, as before -- only its `drop-shadow` outlines the glyph (about 1:1 against the disc; it was 1.87:1 on the old orange). A dark glyph on pale markers (a luminance-gated class in `_renderLightsHTML` and `updateLights`) would fix it, but it changes the look of white and cool-white colour bulbs too, so it was left for the owner to decide. The icon-only and minimal-ui glyphs keep their dark stroke and are unaffected.

**No UA tap highlight, card-wide (`:host { -webkit-tap-highlight-color: transparent }`).** Reported
as a sharp dark square, exactly the marker's 35x35 box, behind the round selection ring for ~200 ms
on every touch selection (tap or long-press add). It was not the card's CSS. Turning off, one at a
time, the `::before` transitions, the `.light` opacity/filter transition, `.light.selected { z-index:
3 }` and the `--light-desat` filters changed nothing (dip -22.6 every time). The compositor layer log
(`LayerTree`) showed a 35x35 layer with reason **`LinkHighlight`**: Chrome/WebView's tap highlight,
drawn over the BOX of the tapped `role="button"` element, so a round marker gets a square. HA sets
`rgba(0,0,0,0.1)` on `partial-panel-resolver` and the property INHERITS, so real dashboards on Android
showed it (half as dark as Chrome's ~20% default, which is what the demo page had). A declaration on
`:host` beats the inherited value. Card-wide rather than on `.light` because every touch target here
already draws its own press feedback (the ring and hold pulse on markers, `:active` scale on presets,
the power toggle and plan links), and a square flash over a round swatch is the same defect.
Measured on the owner's config with trusted CDP touch, corner minus same-radius-axis luminance:
v1.56.2 -22.6 (Chrome default), -13.4 (HA's 0.1), -24 (hold-add); fixed -1.4..-2.7 (the ring's own
glow), no `LinkHighlight` layer. The settled frame is byte-identical (max pixel diff 0 over 1600x500).
Local only, like the demo kit: `.harness/flash-probe.mjs <dir> [cycles] [src]` (`PROBE_LAYERS=1`,
`PROBE_HA=1`, `PROBE_HOLD=1`) records it on `flash-probe.html` (demo.html with `?src=` and `?ha=1`),
`python .harness/flash-analyze.py <dir>` exits 1 on a square; `.harness/tap-highlight.test.js` checks
the declaration on what `_styles()` emits.

---

## 4. Selection & Interaction State Machine

**Pointer events (`_attachEventListeners`):** All canvas pointer events flow into `_onPointerDown` / `_onPointerMove` / `_onPointerUp` / `_onPointerCancel`. `_handleCanvasContextMenu` opens more-info on right-click and clears any pending long-press.

**Modes:**
- Locked (default `_lockPositions = true`): tap → select / toggle (per `switch_single_tap`); 500 ms long-press (650 ms mouse) → `_applyHoldGesture`. The canvas gets `touch-action: pan-y pinch-zoom` (class `touch-scroll`, gated by `canvas_touch_scroll`) so vertical swipes scroll the page.

**The long-press is selection-dependent, and that is the whole touch story.** With an EMPTY
selection it opens more-info, as it always did. With a selection live it ADDS that light to the
group, because a phone has no Shift key and the hold is the only gesture left that can say "and this
one too". `binary_sensor` (anything `_isSelectableEntity` refuses) keeps more-info in both states:
there is nothing for the selection branch to do, and a gesture that does nothing reads as broken.

**Add, never toggle, and the reason is that a hold has no arming state.** Shift-click and Enter can
toggle because they SHOW what they are about to do — the modifier is held and felt, the Enter path
has a focus ring on its target. A hold shows nothing: the finger is down and the marker is under it,
with the selection ring hidden by the fingertip, so a toggle's outcome would depend on membership the
user cannot see. The failure compounds, because the natural response to a gesture that seemed not to
register is to repeat it — and a toggle's second hold silently removes what the first one added. Add
is monotone: no hold ever makes the group smaller, so repeating is always safe. Removal keeps the
homes it has (Shift/Ctrl/Meta-click, Enter on a focused light, tap empty canvas to clear).

Holding an ALREADY-selected light is therefore a set no-op — but not a dead gesture. Setting
`_longPressTriggered` is what stops the RELEASE running the tap path, and a tap REPLACES the
selection with that one light, so the hold actively protects the group the same press would otherwise
have wiped. The feedback fires either way, because a gesture that reports nothing is one the user
repeats.

`_applyHoldGesture(entity, pointerType)` is the single implementation, and it is IDEMPOTENT through
`_longPressTriggered` **plus the durable `_longPressHandledAt` timestamp** because two events race
for it: the `_longPressTimer` callback, and the `contextmenu` Android raises from the same ~500 ms
hold. The boolean alone is not enough — `_onPointerUp` and `_cancelActiveInteractions` both clear it
AND `_holdArm`, and Android's real order is timer -> pointercancel -> contextmenu, so by the time the
menu arrives both guards read "no hold here" and it falls through to more-info, which then opens on
top of the selection the hold just edited. Measured in a browser: the light was added AND the dialog
appeared. `_longPressHandledAt` is cleared ONLY at the arm site, so it cannot be wiped by the very
events it exists to survive, and its 1000 ms window cannot swallow a deliberate second hold (which
needs 500 ms of press to even start). `.harness/hold-gesture.test.js` pins it; removing the guard
makes that one case fail and the rest pass. Whichever lands first performs the gesture;
`_handleCanvasContextMenu` swallows the menu for the other. `_holdArm` (`{entity, pointerType,
pointerId}`, armed at pointerdown, cleared at pointerup/cancel/slop) is how that handler tells a
finger from a right-click — a `contextmenu` event carries no `pointerType`. Mouse right-click is
therefore still unconditional more-info, and with the hold reassigned on touch it is the desktop
escape hatch. On touch the escape is to clear the selection first (a tap on empty plan, or Escape),
which is one tap and already existed.

**Selection commits on RELEASE for every pointer type**, via `_pendingTap`. It used to commit on
mouse-DOWN, which cannot coexist with hold-to-add: the press had already replaced the selection with
the one light under the cursor, so 650 ms later there was nothing left to add it to. The mouse now
walks the same `_onPointerUp` path touch always used, whose `isTouch` guards give it exactly the old
semantics. Two deliberate consequences: a mouse press that slides >12 px off the marker no longer
selects it (`_onPointerMove`'s slop cancel now applies to the mouse too), and `switch_single_tap` on
a mouse is the one branch that still fires at pointerdown — it is a toggle, not a selection, so the
hold has nothing to race it for. `.harness/hold-gesture.test.js` extracts both methods out of the
shipped file and drives the race, the toggle-out, the `binary_sensor` fallback and the haptics.
- Edit positions (`_editPositionsMode`): tap → select; drag → reposition; arrow keys nudge. This is **editor-session state, never config**: the editor broadcasts `spatial-card-edit-mode` window events (and answers `spatial-card-preview-hello` from recreated preview cards); only a card inside `hui-card-preview` (`_isInsideEditorPreview`) honors them. Legacy `_edit_positions`/`_editor_id` keys in saved configs are ignored by the card and stripped by the editor.
- Rubber-band: a pointerdown on empty canvas arms `_selectionStart`/`_selectionPointerId`; the `.selection-box` materializes only after 5 px of movement, hit-testing is rAF-coalesced and diffed, and a completed tap (not pointerdown) is what deselects. Touch ownership is decided in JS, not by touch-action: the canvas is `touch-action: auto` (class `touch-scroll`) and `_handleCanvasTouchMove` (non-passive) rules on the first cancelable touchmove — movement within ~22° of vertical is declined to the browser (native scroll → pointercancel, selection kept, box never created thanks to a touch gate on box creation), anything else claims `_selectionTouchClaim = 'select'` and preventDefaults every subsequent touchmove so the marquee can then travel in any direction. A ~300 ms still hold (`_selectionHoldTimer`) claims 'select' outright for deliberately vertical box drags; `_handleCanvasContextMenu` swallows Android's ~500 ms long-press contextmenu while claimed.
- Preset hold-to-preview sets `_suppressPresetClick` so the synthesized click on release never applies the preset.

**`selection_mode: 'lasso'` draws a freehand outline instead of a rectangle**, and it is deliberately
a change of SHAPE and nothing else. Default stays `'box'`, so an existing card renders and behaves
byte-identically -- verified: no config key produces a `.selection-box` div, records zero lasso points,
and returns the same four lights a rectangle always did.

**`_selectionBox` stays the one "a band is live" handle whichever shape it holds.** Five sites arm,
drive, commit and abort the gesture (the hold-timer claim, the 5px lazy materialize, the per-frame
driver, the pointerup commit, `_cancelActiveInteractions`), and every one of them treats that field as
a boolean. A parallel `_selectionLasso` would have meant teaching all five about a second handle --
including the abort path, which is precisely where this card has been bitten before (section 7, the
grip drag that never got a pointerup). `_createSelectionShape` returns a `div.selection-box` or an
`svg.selection-lasso` and the rest of the machine does not care.

**The hit test is one function with a predicate.** `_selectLightsWhere(hits, rect)` walks the
markers and asks about each one's on-screen centre relative to the canvas. `_selectLightsInBox` and
`_selectLightsInLasso` are both a few lines over it, so the exempt filtering, the additive base and the
no-op guard exist once -- the alternative was a second copy of the block this section spends four
paragraphs explaining. Screen space, not plan percentages, is also what makes the lasso correct under
`plan_rotation` for free: the markers are already where the turn put them.

**The centres are MEASURED once per band, not once per frame.** `_createSelectionShape` calls
`_markerCentres()` before it writes anything: one canvas `getBoundingClientRect` and one per `.light`,
the same rect and the same centre arithmetic the per-frame walk used, while layout is still clean. The
result rides on the band (`_selectionBox._hitCentres`, in px, with the canvas box it was measured in),
so it dies with it, and every claim, lazy materialize and swap measures afresh. Measured, not computed
from config, because the band selects what is DRAWN: a per-entity `style_overrides` or the card's
`custom_css` can move a marker off its configured point, and a drag across the drawn marker must take
it. The candidate set is the same `.light` list: markers are only created by `_renderLightsHTML`, and
`_renderAll` cancels a live band before it writes.

Per frame the walk now costs no marker reads at all. It used to cost one `getBoundingClientRect` per
marker, behind a canvas read that paid for the layout the band's own write had just dirtied. The box
shape still reads the canvas once per frame, to notice a resize; the lasso takes its canvas box from
`_extendLasso`, which reads it before its own writes and keeps it on the band
(`_selectionBox._hitRect`). If that box differs from the one the centres were measured in, the centres
are scaled to it, which is what percentage-placed markers do; a CSS offset in px scales along with
them. Measured over a 40-move mouse drag on a ~60-light plan at 1x: `getBoundingClientRect` calls went
from 2611 to 223 for the box and from 2443 to 149 for the lasso, with the same selections and
commits; of those, one per marker plus one for the canvas are the measurement the band takes when it appears.

The cost of not re-measuring: nothing a band does moves a marker, but a marker that moves while one is
up -- a keyboard nudge, undo or redo mid-drag, the 200 ms `_smoothApplyPositions` slide of
one of those still running when the band appears, or `custom_css` that moves a marker when its state
changes -- is hit where it was when the band appeared. With no band live (no caller does that today)
`_selectLightsWhere` measures for itself.

**A lasso of two points selects nothing, and that is how the commit bug was found.** `_extendLasso`
commits a vertex only once the finger is `LASSO_MIN_STEP` (3px) from the last COMMITTED one. The first
version measured from the last point in the array and REPLACED it when the step was too small -- so on
any drag whose pointermoves are finer than the threshold (a trackpad, a slow finger, a high-frequency
pointer) nothing was ever committed: one point crept along behind the cursor. Measured at 2px steps
over an 1880px perimeter: **2 points out of 940 moves**. The live tip is now drawn and tested without
being committed, so the outline still reaches the finger. Same sweep after: 352 points.

**`pointInPolygon` is a WINDING NUMBER, not even-odd parity, and that difference is the whole of
"going back inside must not unselect".** A hand-drawn lasso crosses itself constantly: you re-enter
the region you have already enclosed, loop, and leave. Even-odd counts that pocket as enclosed TWICE
and therefore outside, so it punched a hole in the middle of the selection and dropped whatever stood
in it. Reported with a screenshot and reproduced exactly -- 8 of 9 lights, the centre one missing --
before anything was changed. Winding counts DIRECTION instead of crossings, so a second lap adds to
the first rather than cancelling it. Dan Sunday's `wn_PnPoly`; the half-open `<=`/`>` comparison is
what stops a vertex being counted twice.

**The convex hull would also have closed the hole, and would have been wrong.** "Outermost limits"
taken literally fills every concavity, and the U-shaped lasso -- the one case that distinguishes this
feature from a wider rectangle -- would have become a filled rectangle. `concave` and `reentrant` are
therefore asserted TOGETHER: the fix has to close the pocket while still excluding the notch, and
either one alone is passable by a wrong implementation.

**And winding alone was still not "the outermost limits", which this section claimed it was.** It
fixed the pocket you get by doubling back the SAME way round; a pocket circled the OTHER way still
cancels to zero. A spiral scribble makes both kinds, which is how it came back a second time with a
screenshot. Reproduced on the predicate in two lines: the same inner square wound one way fills, wound
the other does not.

**No ray-casting rule can fix that**, and that is a property of the question rather than of the
implementation: a hole and the outside world have the same winding number (0) and the same crossing
parity (even). `lassoEnclosure` therefore asks the only question that separates them -- what can reach
the EDGE of the plan. It rasterises the outline onto a 128x128 grid, floods from the edge through
whatever the line does not occupy, and every cell the flood never reached is enclosed, holes included
by construction. The flood is confined to the outline's bounding box grown by one cell and seeded from
that box's rim, which gives the same answer: every line cell is inside the box, so a cell outside it
reaches the edge in a straight line, and any path from the edge into the box crosses the rim. A lasso
round one room therefore floods a few hundred cells per frame instead of all 16384: 9.9 -> 1.4 ms over
the frames of a lasso of about 120 points at 1x. 882 outlines (spirals both ways round, off-canvas,
empty and one-point) gave 0 differences against the whole-grid flood over 14.7M point checks.

`_selectLightsInLasso` ORs the two: `pointInPolygon` is exact and decides the boundary to the pixel,
the grid decides whether a point it called "outside" is actually sealed in. A cell the LINE passes
through gets no opinion from the grid and falls back to winding, so cell size costs nothing at the
boundary -- only inside a pocket, where a light is nowhere near an edge.

A grid rather than a canvas because this runs in the per-frame hit test: a `Uint8Array` and a stack
cost nothing, while `getImageData` would stall on a GPU readback every frame. Measured on a
658-point spiral: every light under the outline selected.

**The flood must not fill genuine concavities, and that is the test that matters.** `opposedLoop`
asserts the counter-wound pocket IS selected and the open side of a U is NOT, together -- either one
alone passes with a wrong implementation, and a convex hull would pass the first and fail the second.

**The painted fill is now a SUBSET of the selection, and this section used to claim otherwise.**
`fill-rule: nonzero` cannot express "whatever cannot reach the edge", so a counter-wound pocket is
selected but not shaded. Measured with `isPointInPath` on the emitted `d`: the pocket's centre is
selected, and covered by neither `nonzero` nor `evenodd`. The error is in the safe direction -- you
always get at least what was highlighted, never less -- and closing it needs sub-loop decomposition
or a blocky grid-derived fill, neither of which is worth it for a transient gesture affordance. The polygon is implicitly CLOSED -- the drawn path closes itself with `Z` from the
first move -- so the closing edge, the one nobody draws and the one that decides the lights near the
start of the sweep, is tested exactly as it is shown.

**The band is three paths over one `d`, because a glow is a stack and not a colour.** A warm fill
underneath (`rgba(255,203,84,0.20)`), a 7px halo blurred by 4px, then a 1.7px near-white core with a
gold `drop-shadow` and a marching dash. All three take the same `d` in one `querySelectorAll` write,
so the halo cannot drift off the core. The march is disabled under `prefers-reduced-motion` -- the
card's global rule only zeroes `--transition-fast`, and an animation needs saying separately.

**The band is its own compositor layer, and its march is stepped.** `.selection-lasso` carries
`will-change: opacity`, so the layer exists exactly as long as the lasso SVG does; z-index 3 already
made it a stacking context, so nothing paints in a different order. Squashed into the markers' layer,
every pointermove's new `d` and every march frame re-rastered the icons under the band. What the layer
costs: a layer census mid-lasso shows 9 -> 11 layers -- the band's own, sized to what it has drawn,
plus a small overlap layer for a selected marker that paints above it. Both go when the lasso SVG is
removed.

The march is `steps(8)` over the same 520ms -- 2 units a step, ~15 changes a second -- because it is a
main-thread animation: every frame that changes it repaints the band and goes through the display
compositor, while a frame where the step does not change paints nothing. A moving finger rewrites `d`
every event anyway, so the steps only pay while the hand rests or creeps. It is a declared look
change: the dash crawls in visible steps instead of gliding.

Measured with a finger resting on a live lasso for 2.4s on a ~60-light plan (1x): the layer alone took
GPU tile raster from ~580ms to ~250ms (the plan-sized layer under the band repainted 6 times instead
of 257); the steps alone took ~280 -> ~125 paints and ~265 -> ~115 GPU render passes, with or without
the layer; both together, 128 paints, 116 render passes and 136ms of tile raster, against 279 / 261 /
621ms before.

**`selection_color` is RGB rather than a CSS colour, and that is a constraint rather than laziness.**
The band needs the one hue at four alphas -- fill 0.20, halo 0.55, core, glow 0.95 -- so the
components have to be separable. A named colour or an `hsl()` cannot be taken apart without a browser
to resolve it, and `setConfig` legitimately runs before there is a rendered document to ask.
`_normalizeSelectionColor` therefore takes `[r,g,b]`, a hex string or an `rgb()` string (via the
existing `_parseColorToRGB`, whose NaN guard is what stops `'#gggggg'` reaching the stylesheet), and
anything else returns null and keeps the default rather than emitting something broken.

**The core is DERIVED, not a second setting.** `selectionCore` mixes the base 72% toward white, which
for the default gold lands on rgb(255,240,207) -- within four of the `#fff4cf` that was hardcoded
before, so the formula reproduces the look it replaces. A blue band with a warm-white core would read
as two unrelated lines, which is what a fixed core colour would have given.

It colours the BOX marquee too, because the option names the band and not one of its two shapes.
Unset, both keep exactly what they had: the rectangle its `--accent-primary` mix, the lasso its gold.

**The floating panel hides while a band is live.** Reported against the lasso, where
you routinely draw straight across the controls, and true of the rectangle too: the
pointer is captured by the canvas, so the panel cannot be used mid-drag and is
purely an obstacle. `_syncSelectingClass` toggles `.selecting` off `!!_selectionBox`
-- the band's own lifecycle IS the state, so there is no second flag to leave stale.

`transition: none` on the way out so it is gone by the time the hand has moved;
removing the class hands it back to the base rule's 200ms fade. The rule sits AFTER
`.controls-floating.visible` because both are two classes and source order is what
decides at equal specificity -- the same trap the `selection_color` override fell
into one release earlier. And, since v1.56.2, after `.auto-placed` too:
it used to sit above it, so whenever the panel was tracking a selection (an
additive band, or a band starting while the deselect fade still holds `auto-placed`)
`.auto-placed`'s transition won and the panel faded for 200ms instead of going at once.
A slide still running when the band starts is stopped by `_syncSelectingClass` itself:
since v1.57.0 the slide is a script animation (§7), and no rule reaches one.

**ONLY the floating panel.** `controls_below` is in FLOW, so hiding it would collapse
the card's height mid-gesture, which is a worse interruption than the one being
fixed. Measured: card height 955px constant through a drag with `controls_below:
true`, and no class applied.

**`updateLights` calls it too, which is what makes a stranded panel impossible.**
That is the one failure here that would be worse than the original complaint -- a
card whose controls never come back is unusable in a way an obstructive panel is not
-- so the class is reconciled on every state tick rather than only at the five band
create/destroy sites.

`.harness/lasso.html`: `panelStepsAsideBoth` (both shapes: visible -> opacity 0 and
`pointer-events: none` mid-drag -> visible on release), `panelNeverStuck` (an
interrupted drag restores it, and a later state tick does not resurrect the class)
and `belowUnaffected`.

**Those probes must not sample AT 200ms.** The fade back in is exactly
`--transition-base`, so a sample on the boundary reads 0.86 or 1 depending on
scheduling -- which is what made `panelStepsAsideBoth` and `panelNeverStuck` trade
failures between runs while the card was correct in both. They sample at 400.

**A hidden panel drops its backdrop blur -- once nobody can see it.** `backdrop-filter` is a
render pass of its own in the display compositor -- a read-back and a blur of the panel's box --
in every frame the panel takes part in, at opacity 0 too, and opacity 0 is where a wall tablet
spends its day. Two rules, after `.selecting`:

- `.selecting` drops it at once: that panel is at opacity 0 at once (`transition: none`).
- A panel that is neither `.visible`, `.auto-placed`, `.dragged`, `.selecting` nor `.dragging`
  drops it through `transition: opacity var(--transition-base), backdrop-filter 0s 0.25s`: a
  delayed transition keeps the old value until it starts, so the blur outlasts the 200ms fade and
  then goes in one step. That covers a panel at its CSS anchor, which matches the moment `.visible`
  goes. A placed panel holds `.auto-placed` until its fade has finished (`_cfClearTimer`) and loses
  the blur 0.25s after that. A hand-placed panel keeps its blur while hidden.

`.selecting` and `.dragging` stay OUT of the second selector on purpose: without its last two
`:not()`s it matches those panels too, and at (0,4,0) its transition list outranks their
`transition: none` (0,2,0) and fades a panel they exist to snap away -- measured, 11 visible
frames instead of none. Measured at 1x: render passes per swap 2 -> 1 with nothing selected (light
bumps) and during a lasso (265-269 -> 135-136 passes in 2.4s); unchanged during the deselect fade.
A layer census with nothing selected: drawing layers 6 -> 4. Pixel-identical at rest in every
state, and the blur is on through every frame of every fade. The fixed `dark` and `light` palettes
paint the panel at 95% opacity, so even a VISIBLE panel shows its blur at 5% strength; dropping it
there too would be a small visible change and is not done (`theme.glass` is the only option that
sets `--controls-backdrop`).

**All three selection options have editor rows, under Interaction**, and each one
DELETES its key at the default rather than writing it -- nobody's YAML should grow a
`selection_mode: box` line for choosing what it already had. The colour writes the
hex STRING rather than converting to a triplet, because `_normalizeSelectionColor`
already accepts both and a second parser in the editor is a second thing to keep in
step. `_setDOMValues` renders either form back into the field, so a card configured
as `[80, 220, 255]` in YAML does not come up showing an empty colour box.

**`_bindColorField` does NOT fire `config-changed`; its store callback must.** Both
existing callers are `_setThemeKey` / `_setLightFieldKey`, which fire it themselves,
so the binder never had to -- and a new callback that only writes `this._config`
changes nothing HA ever sees. Caught by driving the field in
`.harness/editor.html#selectionRows` and reading the emitted config off the event:
the mode and the hold committed, the colour silently did not. Existence of a control
is not evidence that it is wired, which is the whole reason that probe drives each
row instead of querying for it.

**`selection_swap_hold` borrows the other shape for one drag**, and the swap is a per-gesture FLAG
rather than a mutated config: `_effectiveSelectionMode()` is the single place that answers "which
shape is this drag", and both the shape factory and the move driver ask it. `_config.selection_mode`
stays the user's answer; the gesture's answer is `_selectionSwapped`. Reset at pointerdown and in
`_cancelActiveInteractions`, so a swap can never outlive the drag that earned it.

**It is off by default (0), and that is a judgement rather than caution.** The gesture it costs --
press, pause, drag -- is one a hand makes without meaning to, most obviously on a desktop where
somebody presses, thinks, and then drags. Every other option added in this area defaulted to
preserving what existing cards already did, and this one is the most invisible of them if it goes
wrong: you would get the wrong shape occasionally and have no idea why.

**Two hold timers now run on empty canvas and they can fire in either order.** `_selectionHoldTimer`
(300ms, TOUCH only) settles an argument with the page scroller and materializes the band as its cue;
`_selectionSwapTimer` (configurable, EVERY pointer type, because which shape you want is not a touch
question) swaps the shape. Both orders are covered by one mechanism and both are measured:

- **Swap first** (hold under 300ms): nothing is on screen yet, so the swap only sets the flag, and
  the claim then materializes the swapped shape because the factory asks
  `_effectiveSelectionMode()`. Measured at `selection_swap_hold: 200` on touch: the band comes up as
  a lasso on a `box` card.
- **Swap second** (hold over 300ms): a band exists, and it is exchanged. Nothing is lost doing so --
  the claim fires on a STILL finger, so the band is a zero-size box or a one-point lasso that has
  not been drawn into. Measured at 500ms: the box is replaced by a lasso mid-hold, and the exchange
  IS the feedback, alongside a double buzz.

Movement disarms both on the same 10px slop: a drag that set off immediately asked for the shape it
was configured with. A pending hit is dropped on swap, because it describes the shape that just went
away.

**`.harness/lasso.html` pins it four ways**: `swapHold` (both directions, off-by-default,
move-disarms, and that the next gesture is back to normal -- the "per drag" half of the promise),
`swapVsClaim` (both firing orders), `swapClamp` (10 -> 150, 99999 -> 5000, junk and negative -> 0)
and `swapAbort` (an interrupted hold leaves no timer to swap a later gesture).

**Two paths in that harness, not one, and the reason is worth keeping**: a lasso wants a closed loop
while a rectangle is start-corner to finish-corner, and a loop ENDS back at the start's x -- i.e. a
box of zero width. The first version of `swapHold` used one loop for both and reported the lasso->box
case selecting nothing, which looks exactly like a broken swap and was a broken test. Each probe now
passes the path its EXPECTED shape is drawn with.

**The override block is emitted only when the option is set, and it has to come LAST.** Both halves
are load-bearing and the second one was got wrong first: the block was anchored next to
`--color-bar-h` near the top of `_styles()`, 400 lines ABOVE the band's own rules, so at equal
specificity source order handed every declaration back to the defaults. Every variant measured
identical to unset -- the setting looked completely inert while being perfectly well parsed. It now
sits after the `prefers-reduced-motion` rule, i.e. after every base band rule there is. The lesson
generalises: in a single-template stylesheet, an override's POSITION is its specificity.

**The concave case is the only test that distinguishes a lasso from a bounding box**, so it is the one
`.harness/lasso.html` leads with. A U drawn round a 3x3 grid, notch between x=334 and x=366, with two
lights at x=350 inside it: seven arm lights selected, both notch lights excluded. A bounding-box
implementation returns all nine and passes every other probe in the file.

Nine more pin the rest: `boxStillDefault` (the untouched default), `modesAgree` (both modes return the
same four lights for a convex rectangle), `exempt`, `additive`, `rotated` (a quarter-turned plan),
`abort` (`_cancelActiveInteractions` mid-lasso leaves no orphan SVG, no stale points, no pending hit,
and the canvas still selects afterwards), `thinning`, `basic` and `drawnMatchesTested` (the static
predicate against hand-built polygons, including a two-point degenerate and a concave notch).

**Not affected by group selection.** `group_exempt_overrides` is a per-entity map (`{entity: true}`,
the same shape as `icon_only_overrides`; in YAML usually `group_exempt: true` on the light's own
`entities:` entry, which setConfig unpacks into the map, §0) marking lights that must never be caught by a selection they
were not individually asked to join. It exists for fixtures that share a plan with ordinary lights but
should not share their commands -- the reported case was UV projectors, two or three per room.

**The line is DIRECT versus IMPLICIT, not gesture versus gesture.** `_isGroupExempt` is consulted by
exactly five sites, and all five are places a light gets caught for merely being present: the
rubber-band (`_selectLightsWhere`, which is now both the box AND the lasso -- one call site because
one function), Ctrl/Cmd+A, and the three "nothing selected, so act on the whole
plan" fallbacks in `_getAdaptiveTargets`, `_applyScriptButton` and `_applyEffectPreset`. Everything
aimed at one marker still works untouched -- tap, long-press, Shift/Ctrl/Meta-click, Enter on a focused
light. A tap in particular REPLACES the selection with that one light, so it can never sweep a
projector in with the ceiling lights; that is why it needed no exemption and why the option's name says
GROUP selection. Later implicit selections filter the same way, for the same reason: a room tap
(`roomMembership`'s `selectable`, §4a) and a default selection's area fallback (`_areaLights`, §4b).

**Explicitly naming the light wins, everywhere.** `default_entity`, an effect preset's own
`restricted` list and a light id in `default_selection` (§4b) are the user pointing at it by hand,
which carries the same authority a long press does, so none of them is filtered. Only the implicit `[...this._config.entities]` fallback is. Verified: a
script button with `default_entity: light.uv_a` and nothing selected still targets the projector, while
the same button without one targets the ceilings alone.

**The marquee filters on the way IN, not on the way out.** `inside` is built without exempt lights
rather than stripping them from the committed target, because the additive marquee unions `inside` with
`_selectionBase` -- and the base may hold an exempt light a long press deliberately put there. Filtering
the result would have deleted it the moment the band swept back over it. Verified: a long-pressed
projector survives a subsequent Shift-drag that adds two ceiling lights.

**Deliberately NOT folded into `_isSelectableEntity`.** That predicate answers a different question --
whether the entity can ever be selected at all (a `binary_sensor` cannot) -- and it gates the long-press
branch in `_applyHoldGesture`. Merging the two would have made a long press on an exempt light open
more-info instead of adding it, which is the one thing the feature exists to allow.

**Render and apply compute the same pool independently, so both must filter.**
`_getAvailableEffects` decides which effect buttons EXIST; `_applyEffectPreset` decides what they hit.
Filtering only the second shipped a button that drew, took focus, announced itself and did nothing --
with nothing selected, an effect only a UV projector exposes passed the visibility count and then hit
apply's `supported.length === 0`. But `pool` there serves five jobs and only one is implicit bulk
targeting, so the filter goes on a SECOND list used for the visibility count alone: the effect_list
harvest, the "nobody has effects" bail and the `presetLights` prerequisite all keep the full pool. A
preset that NAMES exempt lights keeps the unfiltered count too, because apply's restricted branch keeps
them -- filtering there would hide the "UV effects" preset someone will obviously write, trading a dead
button for an unreachable feature. An empty count returns false, or the `all` mode is vacuously true and
the dead button is back by another route.

`_getActivePresetColor`, `_getActivePresetTemp` and `_getActivePresetEffect` scan for UNANIMITY to
decide which preset reads as active, and their whole-plan branch filters for the same reason: one
projector running its own colour de-highlighted the preset that was active on every real lamp.
Reachable only with `default_entity` set, since all three bail at `controlled.length === 0` first --
a test that forgets that returns null for an unrelated reason and proves nothing.

Select-all gained `_isSelectableEntity` while it was being edited: it had never had it, so Ctrl/Cmd+A
swept up `binary_sensor` entities that no other selection path takes and nothing downstream can act on.

The plan shows no affordance for an exempt light, deliberately: these are the user's own fixtures on
their own floor plan, and a badge on two or three markers per room is clutter in exchange for
information the editor already states per entity. `.harness/group-exempt.html` pins all of it,
including that a card with no exemptions configured behaves exactly as before.

### 4a. Room tap (`room_tap`)

**A tap on a room's floor selects the room; a hold adds it.** Opt-in (`room_tap: true`, absent
otherwise -- the editor switch DELETES the key when off, so a card that never turned it on keeps a
byte-identical config and renders no room layer, no caption element and no room CSS at all).

**Rooms are computed, never configured.** The static model sits after `pointInPolygon`:
`roomGeometry(walls, dividers, aspect, opts)` rasterises the SAVED walls -- `_config.glow_walls`,
never `_wallList()`, which hands back the draft mid-edit -- onto a `ROOM_GRID` = 768 cells on the
plan's long side, as capsules of radius 0.75 cell, and labels the free cells 4-connected; anything
touching the border is OUTSIDE. In PLAN percent, so a quarter turn changes nothing. Three repairs
make a hand-traced plan behave, all measured on the reporter's own 59-wall plan against an
independent Python analysis (a 46-check scratch comparison run while building it, never committed;
identical membership):

- **Near-miss bridges.** Wall ends within `EPS = 0.006 x long side` of another wall are joined, or a
  corner traced 3px short leaks a room into the next.
- **Implied doorways.** A dangling end facing another end within 10 deg, forward gap <= 15% of the
  long side, lateral offset <= max(2 EPS, 0.1 t), nothing crossing, and the gap <= 0.5 sqrt(area of
  the smaller side) -- iterated up to 5x. A doorway left open while tracing must not merge two
  rooms; `room_auto_doorways: false` turns it off (7 rooms instead of 10 on the reference plan).
- **Pocket adoption.** A light-less space is not a room, but one with less than a third of its ring
  touching OUTSIDE is adopted by its lit neighbour (the Salon's furniture box), so tapping it taps
  the room around it and its walls do not punch a hole in the outline.

**Doors always count as closed.** A room that changed membership when a door opened would make the
same tap do two different things; `_door` is ignored here, by design.

`room_dividers` are walls for rooms only: normalized by `_normalizeGlowWalls` (so every wall form
works), never drawn, never occlude. The reference plan needs one, `{x1: 82.57, y1: 19.23, x2: 82.57,
y2: 32.14}`, to split Hallway | Entrance (11 rooms).

`roomMembership` snaps each light off its wall (lights sit ON walls constantly -- a sconce, a
strip) by searching 4 cells for a labelled one, and returns `{rooms: [{id, labels, members,
selectable, exempt}], roomOfLabel, dead}`. `selectable` excludes `_isSelectableEntity` failures AND
`_isGroupExempt`, the same filter the band uses: a room tap is the most implicit selection there is.
`roomOutline` traces each room via closing (2 grow + 2 shrink, so a light-sized notch does not
crenellate the edge), edge following and Douglas-Peucker on the OPEN loop -- simplifying the closed
one collapsed every outline to nothing, because its first and last points coincide. Restricted to the
room's bounding box: 70ms -> 15-26ms for the whole plan. Every label's box comes from ONE pass over the
grid per geometry (`geom._labelBoxes`, label 0 included, so any label list selects exactly the cells a
`Set` of it would). The label test is a `Uint8Array`. The boundary edges live in two typed slots per
grid vertex, because a vertex has at most two outgoing boundary edges; the slots are popped last-in
first-out, as the per-vertex arrays were, and `order` replays the insertion order the Map iterated in.
So the loops, and the paths, are the ones the Map version traced: 2078 outlines compared byte for byte
over 12 plan variants (aspects 1/1.6/4.15, dividers and doorways on and off) and 60 fuzzed plans, 0
differences. Every outline of a ~60-light plan, in node at 1x: 9.3 ms -> 5.4 ms cold, 9.3 -> 3.5 ms
warm.

**Caching is by CONTENT, one geometry per card** (`_roomModel`). The arrays' identity is still the
first check. When it fails (every setConfig re-normalizes them), the card compares a content key with
the geometry it holds: everything `roomGeometry` reads, i.e. `ROOM_GRID`, the aspect rounded to 0.01,
the doorway flag, and every wall's and divider's `x1,y1,x2,y2` as the number it divides. Only a
different key cuts again, and the new geometry replaces the old one. So a setConfig that
re-normalizes the same walls keeps the cut. Nothing is shared between cards and nothing outlives one:
a geometry keeps two grids at 5 bytes a cell (~0.7 MB for a plan four times wider than tall, ~2.9 MB
for a square one), so a re-created card (HA re-creates the card on every save, the editor preview on
every keystroke) and a second card on the same plan cut their own, as before.

Membership is memoized ON the geometry (`geom._members`, 4 entries) under the exact
`{id, x, y, selectable}` list. The per-card key (positions to 0.01, plus selectability) still decides
whether to look again between rebuilds, and `updateLights` re-checks it via `_syncRooms`. Outlines are
memoized on the geometry too (`geom._outlines`, by sorted label set, up to 64), and filled in per
model only where missing (`_roomOutlines` / `_traceRoomOutline`). Both memos go through `_roomMemo`
(least recently used out first). The SVG is rebuilt only when the model or the rotation changes
(`_ensureRoomPaths`).

**Every rebuild re-assigns the rooms, even onto the same geometry**, exactly as before: the
membership key is reset whenever the arrays, the aspect or the doorway flag change, every setConfig
included. That is not caution. The key rounds positions to 0.01 and `roomMembership` reads the exact
ones, so a setConfig that moves a light by less than the rounding across a wall must still put it in
its new room, the room a fresh card would give it. The re-assignment goes through `geom._members`
under the exact list, so a same-content setConfig costs a Map hit and a new model wrapper around the
same rooms and outlines. A real change to the walls, dividers, doorway flag or aspect cuts again,
exactly as before. Nothing mutates a geometry once it is cut: `_labelBoxes`, `_members` and
`_outlines` are lazy, deterministic additions. Hit tests between ticks reuse the last settled model.
Measured at 1x on the first version of this cache, whose per-card path this is: three same-content
setConfigs on one card cut, assign and trace nothing after the first.

**The rooms are built after the first paint, not inside it** (`_syncRooms` ->
`_scheduleRoomWarmup`). Take a fresh room layer with nothing that would show a room: no selection,
press, hover or flash (`_roomVisualWanted`). The cut and the outlines are then left to a warm-up,
which starts one frame later and runs in back-to-back timeout slices: the model in one slice, then
~8 ms of outlines per slice, then the paths. This was the largest piece of the first render: 253-329
ms of the ~1.1 s load frame at 6x on a ~60-light plan.

Every slice re-reads `_roomModel(true)`, so a change in between just rebuilds. Three things stop it:

- A null model ends it; the canvas observer and `_onCanvasGeometryChanged` ask again.
- `disconnectedCallback` cancels it (`_cancelRoomWarmup`); the reconnect's repaint asks again.
- A hidden page runs no frame.

So no build runs for rooms nobody can see. It does not use idle callbacks, because they starved
under load: at 6x, only part of the outlines had been traced 1.5 s after ready.

Anything that SHOWS a room still builds synchronously, as before:

- A selection (tap, lasso, Ctrl+A, `_commitSelection`) takes `_syncRooms`' full path.
- A press settles the model and its paths before its hit test (`_armRoomPress`).
- A hit test builds the model.
- A mouse hover that lands during the warm-up reaches `_syncRoomVisuals` without `_syncRooms`, so
  the next slice sees it and finishes everything at once.

Measured at 1x on a cold cache, all identical to before: a tap in the mount's own task selects the
room under it, caption and all, on a 90 deg plan too; a selection of a whole room in the mount's task
outlines it in that same task; a detach during the warm-up builds nothing until the reattach, which
builds them all. The paths now appear 46-84 ms after the append instead of inside it. A mouse resting
on a room right after the append shows the hover preview at 93 ms, against 88-91 ms before; the 80 ms
rest dominates either way.

**The gesture is DECIDE AT RELEASE.** Nothing touches the selection until the hand decides, by
lifting or by moving `ROOM_SLOP` (12px). The hold changes what the decision MEANS, never whether it
happens -- "quick replaces, held adds":

| | before H | after H |
|---|---|---|
| lift on a room | select it (re-tap within 350ms: no-op; tap on a room that IS the selection: clear) | ADD it (never removes) |
| move >= 12px | the configured shape, replacing | the swapped shape (if a swap hold is set), ADDING |
| lift outside every room | clear, as always | clear, as always |

H is `selection_swap_hold` when set (floored at `ROOM_HOLD_MIN` = 250 while room taps are on, in
`_armSelectionSwap` too, so the swap and the room hold are ONE moment), else the light long-press
timings (500 touch / 650 mouse). Shift/Ctrl/Meta on a quick tap toggles the room, as Shift-click
toggles a light. `rp.additive` is captured at DOWN rather than read from `_selectionModeAdditive`,
because the held band rewrites that flag to make itself additive.

**The PHASE the press showed decides, never the clock.** `_commitRoomPress` branches on
`rp.phase` ('tap' / 'armed' / null), so a timer that runs a few ms late cannot turn the add the user
was shown into a replace. Repeat-ness is judged at DOWN for the same reason: what the press shows is
what the lift does.

Edge cases, each pinned in `.harness/rooms.html`:
- **Multi-touch does nothing.** A second pointer anywhere marks the press `multi`; whichever finger
  lifts, the commit is a no-op.
- **Escape during a press** cancels the press and leaves the selection alone (it returns before the
  general Escape branch, which would clear it).
- **pointercancel on an ARMED, still, single finger commits as a lift.** Android can end a long
  still touch that way; the hold had already shown the add. Any other cancel is a cancel. The hold
  also claims the touch (`_selectionTouchClaim = 'select'`), so a drag after it cannot be handed to
  the page scroller -- whose pointercancel would otherwise read as that lift.
- **The 300ms touch claim only claims.** It used to materialize the band AND clear the selection as
  its cue; with room taps on, a still finger may yet lift as a room tap, so it does neither (and does
  not buzz -- the room hold says its own piece).
- The band materializes at 12px rather than 5 while room taps are on: one slop for everything a
  press can turn into.

**Coverage is derived, never stored** (`_coveredRooms`), and it answers two questions KEPT APART:
which rooms are wholly selected (any size), and is that worth drawing. Outlines draw only if the
selection is EXACTLY a union of wholly selected rooms (their exempt members allowed): one stray light
and nothing is outlined, because the outline would claim more than is true. So Ctrl+A and a lasso
that happens to take whole rooms get outlines too. The one-light rule applies only to the drawing:
a selection that is a single one-light room is a light, not a room -- unless that room was just
tapped and the selection is still the one the tap made (`_lastRoomTap.key`). Folding that rule into
the first question made a one-light room count as a STRAY and switch every other outline off, so the
same two rooms drew or did not depending on tap order (review finding). `ROOM_MANY` (4) thins them to
a fine edge, and a thinned room's flash animates the thin core only -- the full look flashing in and
snapping away read as a glitch.

**"The selection is this room" is one predicate**, `_selectionIsRoom`: all its selectable lights and
nothing else but its own exempt ones. Both the clear-on-tap and the "lift to clear" caption use it,
because the OUTLINE already counted a long-pressed UV lamp as part of the room -- comparing sizes
instead turned a re-tap on an outlined room into a silent replace.

**`roomLabelAt` ranks interior labels above the outside, then by REAL distance from the point.** A
sconce centred on an exterior wall is half outdoors by geometry; integer cell distance tied
constantly and the scan order resolved ties top-left, which on a west or north wall is outdoors. That
dropped the light out of its room.

**`_planAspect` returns null rather than guessing.** A detached first render (no box) used to cut the
rooms at 1.6 and cache it; nothing re-cut them when the card attached. `_roomModel` keeps the last
real shape (or has no model yet), and the canvas `ResizeObserver` and `_onCanvasGeometryChanged` both
call `_syncRooms`, so the first real box and a late plan image re-cut them. A press re-checks the
model before its hit test.

**A second pointer never takes over a live floor gesture** while room taps are on: the floor branch
returns if `_selectionStart` belongs to another pointer. Taking it over reset a HELD band's additive
base -- dropping what the hold promised to keep -- and armed a room press nothing would clear, whose
hold timer then drew an armed add with no finger down. A gesture whose capture element has LOST the
capture is treated as dead, or one lift that never arrived would leave the floor dead. Belt and
braces: the band's lift clears any room press, the hold timer bails unless its pointer still owns the
gesture, an Escaped press draws no band when it then moves, and `disconnectedCallback` ends a press
(only the floor gesture -- `_cancelActiveInteractions` would also commit sliders and grip drags). The
5px band threshold is HEAD's strict `> 5` again when no room press is live, so a card without the
option is unchanged to the pixel.

**Visuals.** Two SVGs after the light field, z-index 0, `pointer-events: none`, viewBox 0..100 with
`preserveAspectRatio="none"` and `vector-effect: non-scaling-stroke`, paths in SCREEN percent via
`_toScreenPct` -- a resize costs nothing. The halo is its own SVG because a CSS blur on an SVG
ELEMENT is not dependable across engines while one on the svg box is. Every stroke is clipped to the
room's own inside (per-instance clipPath ids), so it never recolours the wall line. States are
classes toggled by `_syncRoomVisuals`: `covered`, `many`, `armed` (dashed core, fill 0.20 -> 0.12, no
halo -- the halo means SELECTED), `press` (0.08 tint after `ROOM_TINT_MS` = 120, or after the claim on a
touch-scroll card), `press-clear`, `hover` (mouse, after an 80ms rest), and paired `flash-a/b`,
`reflash-a/b`, `pulse-a/b` -- two names per animation, alternated by `_roomFlashParity`, because
re-adding a class does not replay an animation. Pending lights get `.room-pending` (a dashed ring
OUTSIDE the marker, lifted out of the has-selection dim; the `.off` variant needs its own selector to
out-specify the dim's). The canvas gets `room-armed` (`copy` cursor) and `room-hover` (pointer).

The two class sweeps (rooms and halos) re-run only when their inputs change. `layer._roomVisKey`
joins every value they read: covered ids, `many`, armed, press, press-clear, hover, `instant`, and
the flash's id, kind and PARITY. Parity is included, so a replayed animation still changes the key.
`layer._roomVisFirst` retires the key when `_ensureRoomPaths` rebuilds the paths, because a rebuild
always creates a fresh `defs` first child. A new input to either sweep must go into that key.
`.room-pending` is swept only while a ring is wanted or the last sweep left one
(`layer._roomPendingAny`). That holds because nothing else sets the class, and markers and the layer
are rendered together. Measured: ~1.2 ms per update at 6x, on almost every pass.

**The floating panel clears the ROOM, not just its lights** (`_roomPlacementBox`). Reported as "the
color selection modal is overlaid on the room when we select one": placement cleared the bounding box
of the selected MARKERS, and a room's lights sit well inside its walls, so a panel GAP px past them
still landed on the floor that was just tapped, over the outline that says what is selected. When the
selection is exactly whole rooms (`_coveredRooms` non-empty -- the same test the outline draws from),
`_placeFloatingControls` tries `[room + label band, room, markers + labels, markers]` instead of
`[markers + labels, markers]`, centres on the room, keys `_cfKey` on the room ids, and measures the
fits-nowhere fallback against the room. The room's bounds are cached per model in plan percent and
turned to the screen by two corners (a quarter turn maps an axis-aligned box onto one). Gated on
`room_tap`, which is also what keeps `.harness/cf-jitter.test.js`'s stub (no `room_tap`) on the old path.

Measured on the owner's plan with the probe reading the panel's TARGET (`--cf-x/--cf-y`) -- the rect
lies mid-transition in a hidden pane, which first made v1.55.0 look far worse than it was. Wide card
(1100x265, panel 420x205): v1.55.0 covered Kitchen (~5200 px^2) and Bedroom (~1900); now all 8 rooms
0, beside the room since nothing fits above or below a room spanning most of a 265px plan. The
owner's tablet layout (`plan_rotation: 270`, 520px wide): v1.55.0 covered Kitchen ~41000, Bedroom
~20000, WorkShop ~9600, Hotbox ~1800; now all 8 are 0 with the panel BELOW (above for the bottom
room). Without `room_tap`, 33 placements over three widths are byte-identical to v1.55.0.
`.harness/rooms.html`: `panelClearsRoomWide`, `panelClearsRoomTall` (both also assert no selected
MARKER is covered), `panelLightSelectionUnchanged`.

**The incumbent is a (side, BOX) pair on the room path** (`_cfTier`). Review reproduced the first
version against the extracted method: kept as a side alone, the incumbent fitted "past the room" on
one tick and "past the lights" on the next whenever the panel height flapped (a lamp anywhere adding a
preset swatch -- the exact flap `cf-jitter.test.js` uses), so the panel jumped ~85px back and forth on
every unrelated toggle; and a fresh selection could jump 120px on its SECOND identical tick (placed at
a later box for lack of SLOP, then promoted because the incumbent only needs slack >= 0). Now the
incumbent stays at its own box while it fits there, and anything else -- a better box included -- must
win a fresh search with SLOP: it can settle once on a real change, never oscillate. `_cfTier` resets
with `_cfSide` at every site and whenever `_cfKey` changes. The two-box path without rooms keeps the
old per-side loop, byte-identical. `cf-jitter.test.js` gained the three room cases; forcing the room
path back onto the side-only loop fails two of them.

**Both room boxes are UNIONS with the marker boxes** -- `[room + soft, room + hard, soft, hard]` -- because
the outline is traced inside the walls and a sconce ON a wall belongs to the room while its marker pokes
past the outline; a bare room box let the panel land on it, which v1.55.0 never did. The fits-nowhere
fallback and the centring stay on the MARKERS, exactly as before rooms: the side covering the least
room can be the side covering the most lights. `_smoothApplyPositions`, `_repaintCanvasLayers` and the
canvas ResizeObserver call `_syncRooms()` BEFORE placing, so the panel is never placed against a model
the outline has already moved past.

**A hidden pane never delivers a `<dialog>`'s `close` event**, so in the harness Done closes the dialog
but the card stays in wall mode and its statics (wall selection, room pick) leak into the next probe --
measured identically on v1.55.0. `rooms.html`'s `closeEditor` finishes the exit itself when that
happens; editor probes also need a desktop-sized `resize_window` (1280x800+), or every floor tap lands
within 10px of a wall.

**No names on the plan.** The name lives only in the floating panel's grip row (`.cf-room`, absolute,
`aria-hidden`; the announcer says it instead). From HA areas: `hass.entities[id].area_id`, else the
device's (`_entityAreaId`, under `_entityAreaName`); the commonest, plus a second when it holds a
third or more ("server + Workstation"). Names never decide membership. They do decide which room a
`default_selection` area means (§4b), through `_roomAreaRanking`, which repeats this count keyed by
area id: change the rule in both or neither.

`_roomStyles()` is emitted only when `room_tap` is on and sits AFTER the selection-colour override,
so source order cannot hand its rules back to anything earlier.

`.harness/rooms.html` (local only, NOT committed: it carries the owner's real plan image, entity list and areas in `rooms-data.js` / `rooms-plan.png`) runs on that real config, deep-frozen, with their HA areas: `model`
(11 rooms, unique clip ids, names), tap / re-tap within 350ms / re-tap to clear (and the
"lift to clear" caption mid-press) / tap another / tap outside, `holdAdds` (armed class, 3 pending
rings, `+ Hotbox · 3`, selection unchanged until the lift), `holdAlreadySelected`, `heldDragAdds`
(swapped shape, additive), `quickLassoReplaces`, `smallWiggleStillTaps` (9px is still a tap),
`shiftToggles`, `multiTouchNothing`, `escapeCancels`, `cancelArmedCommits`, `touchTap`, `hover`,
`selectAllThin`, `strayLightNoOutline`, `rotated` (90 deg), `disabled` (no layer, tap clears as
before), `noAutoDoorways` and `editorSwitch` (deletes the key when off); its `yaml` probe called `_generateYAML`, which v1.60.0 deleted, so it throws on v1.60.0 and later and should be dropped from the suite list -- plus one probe per adversarial-review finding: `secondFingerDuringBand`, `escapeThenMove`, `oneLightRoomKeepsOutlines`, `exemptRetapClears`, `exteriorWallLight` (all four walls, aspects 1/1.6/4.15), `noRoomTapFivePx`, `shiftAddPulse`, `detachMidPress` and `manyFlashStaysThin`. Run its suites with rAF shimmed to a 16ms timer when the pane is hidden. A probe that reads `#roomLayer` straight after a mount, with no interaction, has to let the post-paint warm-up finish: one frame plus a few timeouts, which `mount()`'s wait covers at 1x; in a hidden pane the frame is the ~1 Hz rAF, so shim it. `model`'s `ms` times a fresh cut on a fresh card; there is no page-wide cache to clear. Its `frame()` is a
30ms timer, not rAF: with the pane hidden rAF runs at ~1Hz, which turned a double tap into two taps
a second apart. And Escape must be dispatched on DOCUMENT, which is where the card listens.

**Cancellation:** `_cancelActiveInteractions()` is the single sink for "abort everything." It releases capture, clears `_dragState` and all timers, drops a queued live colour apply, ends a grip drag (`_endGripDrag`, §7), and commits any pending bar value. It's called from `_onPointerCancel`, `disconnectedCallback`-equivalent (via `_cancelActiveInteractions`), `visibilitychange` (when `document.hidden`), `window.blur`, and at the top of `_renderAll`. The hidden branch of `visibilitychange` also releases the field's scratch canvas (`_releaseFieldScratch`, §8f); the visible branch re-checks the icons and bumps `_fieldGen` before it asks for a draw, so that redraw is a full repaint (§8), and, on a card with a default selection, runs `_dsIdleCheck()` (§4b). Nothing is held while the page is hidden, so there is nothing for it to release.

### 4b. Default selection (`default_selection`, `default_selection_idle`)

**What the map opens on, so a wall tablet shows ITS room selected** (v1.61.0). The value is an HA
area (id or name), light ids, or a Jinja template HA renders to one of those; one config
(`default_selection: "{{ kiosk_area }}"`) then serves every tablet, because the card passes the
Kiosk Satellite tablet's own HA area in as a variable. Opt-in and absent by default. **A card
without it never builds `this._ds`** (the constructor sets null; setConfig's `_dsConfigure` returns
at once when the value is null and there is no state), and every other hook is a guarded one-liner
`if (this._ds) ...`: `set hass` (`_dsOnHass`), `connectedCallback` (`_dsOnConnect`),
`disconnectedCallback` (`_dsOnDisconnect`), the visible branch of `visibilitychange`
(`_dsIdleCheck`), `_roomModel` when it replaces a model (`_dsRoomsChanged`), `_handleKeyDown`
(`_dsOwnsSelection` in its engagement test, `_dsActivity` after Escape and Ctrl+A), and the four
`_dsKick` sites in hot paths listed below. So such a card carries no
subscription, timer, listener or DOM for the feature; D0 in the test pins that, and with a v1.60.0
baseline that its whole lifecycle trace equals the baseline's.

**Keys.** Top-level, normalized in setConfig next to `default_entity`:

- `default_selection` (`normalizeDefaultSelection`): a string is trimmed and `''` is null; a finite
  number becomes its String; a list keeps its strings and finite numbers, trimmed, blanks dropped,
  and is null when empty; anything else is null (off). A string is a TEMPLATE when
  `isTemplateString` matches `/\{\{|\{%|\{#/`; otherwise it is areas and light ids, comma
  separated. `this._dsTemplate` holds the template string, or null.
- `default_selection_idle` (`normalizeSelectionIdle`): seconds, a number or a numeric string. Not
  finite or <= 0 is 0 (never return); anything else is clamped to [`DEFAULT_SELECTION_IDLE_MIN` 5,
  `DEFAULT_SELECTION_IDLE_MAX` 86400]. The minimum is a static so a harness can lower it. Off by
  default, the file's opt-in convention (`selection_swap_hold`): one shared config also runs on
  desktops and phones, where a selection that vanishes after a minute is a surprise.

Neither is a per-entity map, so neither goes through `unpackEntities` / `packEntities` (§0) or
`_pruneEntityKeys`: an unknown id is ignored at resolve time, and a template cannot be pruned.

**Lifecycle of `_ds`: `_dsConfigure(prevDefault, prevIdle)`**, called by setConfig after the
normalizers (setConfig captures the previous two values before it normalizes). A null value tears
the state down (`_dsTeardown`: unsubscribe, cancel the kick, clear the idle timer, remove the
listeners, leave the Kiosk probe's waiters, `_ds = null`). A fresh state, or a changed TEMPLATE,
unsubscribes and drops the cached result. A changed VALUE (JSON compare with the previous one) is
an open (`_dsRequest('open')`); the same value set again keeps the subscription and whatever the
user selected, because HA re-sets config freely (D4l). A changed idle drops the running timer. When
the card is connected it then listens, ensures the subscription, arms the idle timer and kicks.

**The template is rendered server-side, on its own subscription** (`_dsEnsureSubscription`), kept
apart from `_subscribeTemplates` because its variables change independently. One live
`render_template` subscription per key `template + '\n' + JSON.stringify(variables)`: idempotent on
that key, a new key drops the old one first. `ds.wantKey` is the key the card wants now, `ds.subKey`
the key it is subscribed to. The message is `{type: 'render_template', template, variables,
report_errors: true}` (no `strict`, HA's default false). Same race guard as `_subscribeTemplates`,
with one fix that one lacks: `_dsUnsubscribe` BUMPS `ds.gen`, so a subscribe that resolves after it
was superseded or after a disconnect is dropped at once (`_dsDrop`, which also swallows a closed
socket's rejection), and a message carrying a stale generation is ignored. The message callback
also carries the `ds` it was made for, and `_dsOnMessage(ds, gen, key, msg)` requires
`this._ds === ds`: `gen` restarts at 0 with a new state (setConfig removing the option and setting
it again on the same element, which a live hui-card does), and home-assistant-js-websocket keeps
delivering an old subscription's events until its unsubscribe round trip is over, so the number
alone matched a late event of the OLD template and stored it as the new one's result (review
finding, DR4). (`_unsubscribeTemplates`
does not bump `_templatesGeneration`, so an in-flight canvas-template subscribe that resolves after a
disconnect keeps a live subscription while detached; pre-existing, not fixed here.)

- `_dsOnMessage`: `result` goes to `_dsOnResult`. `error` is warned once per distinct text
  (`_dsWarnOnce`, `console.warn`); a level `ERROR` (or none) also counts as a null result, a
  `WARNING` leaves the result alone. A rejected subscribe is warned, clears `subKey` (a later
  ensure retries) and counts as null. No connection counts as null.
- `_dsUnsubscribe` KEEPS `result`, `resultKey` and `resultSubKey` (the key the result was rendered
  for), so a re-attach whose variables have not changed can apply the cached result at once.
- Subscribed from `_dsConfigure`, `_dsOnConnect` and `_dsInputsChanged`; never from `_renderAll`.
  Unsubscribed by `_dsOnDisconnect`, `_dsTeardown` and a template change. home-assistant-js-websocket
  re-subscribes by itself after a websocket reconnect. A plain value never subscribes.

**Variables (`_dsVariables`)**, always the same keys, `''` when unknown: `user` (`hass.user.name`,
the same name HA's markdown card passes) and `user_id`; `kiosk` (true inside the app); `kiosk_name`,
`kiosk_device_id`, `kiosk_area` (an area ID) and `kiosk_area_name`; `query`
(`_queryParams()`: `Object.fromEntries(new URLSearchParams(location.search))`, read at every ensure).
It returns null, meaning "not ready, do not subscribe yet" (`wantKey` null), while the Kiosk probe
has not settled, or while the identity is known but `hass.devices` / `hass.areas` are not loaded
yet. The tablet is only asked who it is when the template names a kiosk variable,
`/(^|[^.\w])kiosk/`, so `query.kiosk` alone does not. The area is computed HERE from the live
registries rather than by `area_id(device)` in the template, because a server-side lookup is not
re-rendered when the registry changes, while `hass.devices` / `hass.areas` are replaced on every
registry event and `_dsOnHass` notices.

**Kiosk Satellite identity** (github.com/jxlarrea/kiosk-satellite, read at main da7091b):

- `kioskFacade()`: `window.kioskSatellite` with `platform === 'kiosksatellite'` and a
  `getDeviceInfo` function, else null. The app injects it at document start, always, into the TOP
  frame only; HA's dashboard is the top document and the card's shadow DOM shares that `window`.
  Absent in a desktop browser and in the HA companion app.
- `_kioskLookup(card)` / `_kioskAsk`: ONE `getDeviceInfo()` per page, shared by every card
  (`static _kioskProbe = {settled, done, info, waiters}`), because the call reads the whole device
  (CPU, memory, storage, every network). It resolves null on failure and never rejects; a null or
  nameless answer is asked once more. After `KIOSK_PROBE_TIMEOUT_MS` (2000) the probe counts as
  settled without an answer, so the template renders with empty kiosk variables; a later answer
  still reaches every waiter (`_dsInputsChanged`), which renews the subscription. A waiter that is
  detached or has lost its `_ds` is dropped and re-reads the probe when it connects again. Outside
  the app the probe is settled at once.
- `_kioskDevice(info)`: the tablet's HA device. Walks `Object.values(hass.devices)` (allowed; never
  `hass.states`) for `manufacturer === 'kiosk_satellite'`: HA's ESPHome integration splits the
  app's project name `kiosk_satellite.bluetooth_proxy` into manufacturer and model. `model` is
  deliberately NOT tested, so a rename of that half upstream does not break the match. The
  manufacturer test is what keeps out another integration's device that shares the tablet's name
  (a media-player integration naming its player after the tablet, with manufacturer
  `Kiosk Satellite`). Then `name` or `name_by_user` equal to the trimmed `info.name`: exact, then
  case-insensitive; then the host of `configuration_url` equal to `info.ip` breaks a tie or stands
  in. Exactly one match is the device; zero or several are no identity (empty kiosk variables),
  with one `console.info` per card (`ds.kioskNoted`). Memoized on (`hass.devices` identity, `info`).
- Why those fields: `getDeviceInfo().name` is the app's Device name setting (Settings > Device),
  falling back to the Android model when that is empty; HA's device `name` is the ESPHome
  friendly_name, which the app fills from the same setting and refreshes on every reconnect, and a
  rename in HA goes to `name_by_user`. The page gets no MAC, no ESPHome node name and, despite the
  app's docs/js-api.md, no `uuid`. `configuration_url` (`http://<host>:<remote-admin port>`) exists
  only while the app's Remote management is on with a password and HTTPS off. So an EMPTY Device
  name (HA then shows "Kiosk Satellite", the page sees the model) or a duplicated one without the IP
  fallback gives empty kiosk variables.

**Resolution: `_resolveDefaultSelection(value)`** returns `{ready: false}` or `{ready: true, ids,
rooms, label}`. `defaultSelectionTokens(value)`: a list is used as is (trimmed strings, finite
numbers as strings), a number is one token, a string splits on commas, and anything else (null,
`''`, a mapping) is no tokens, i.e. no opinion. HA parses a rendered result, so a template that
renders a list arrives as an array and a bare number as a number. Each token, unioned:

1. **A light listed in `entities`** is selected when `_isSelectableEntity`, group exempt or not:
   naming a light is pointing at it, as `default_entity` is (§4).
2. **An unlisted entity-shaped id** (`/^[a-z0-9_]+\.[a-z0-9_]+$/`) is ignored.
3. **Anything else is an AREA.** It needs `hass.areas`, `hass.entities` and `hass.devices`
   (otherwise not ready). `_areaIdFor(token)`: exact matches first, the `hass.areas` key and then a
   name (trimmed); then the same ignoring case, the NAME before the lower-cased key; then an alias
   (case-insensitive). So with one area whose id is `x` and another NAMED `x`, `x` is the first,
   but `X` is the one named `x`: an id is a slug fixed when the area was created, and a name typed
   with other capitals is far likelier to mean the area that has that name today. The first build
   tried the lower-cased key before any name, so `Study` picked the area whose id is `study` over
   the one named `Study` (review finding, DR7). The `kiosk_area` variable passes an id, so it is
   always exact.
   - With `room_tap`: first `_dsAspectPending()`. While the canvas takes its shape from the plan
     image (`_wantsAutoAspect`) and `_imageSizeCache` still holds the probe's pending promise for
     that URL, `_planAspect` falls back to the canvas box, a PROVISIONAL shape (the
     `canvas_height` box), and rooms cut on it are cut again when the image lands: auto doorways
     depend on the aspect, so membership changes and room ids are renumbered. The default is NOT
     READY until then, and the promise gets one `.then` per pending entry that kicks again when
     it settles, because a FAILED image (cached as null) does not change the canvas and nothing
     else would wake the request; a failed or absent entry goes ahead on the box. The first build
     resolved on the provisional cut, and on a UI-made card (no `aspect_ratio`, the plan image
     sets the shape) the selection stopped matching any room the moment the image landed: no
     outline, no caption, no panel beside the room (review finding, DR2a/DR2b). Then
     `_roomModel(true)`; a null model (no measurable plan shape yet) is NOT READY -- wait, never
     fall back, or the open would select something other than what the tap selects.
     `_roomsForArea(model, areaId)`: the rooms whose `_roomAreaRanking` LEADS with the area, else
     the rooms where it is SECOND with count x 3 >= total -- exactly the `_roomName` caption rule, so
     "the room named after this area" is the room whose caption shows it. The matched rooms'
     `selectable` are unioned; two rooms under one area act as a tap plus a hold-add.
   - Without `room_tap`, or with no matching room: `_areaLights(areaId)`, the listed, placed (finite
     `x`/`y`) lights with `_isSelectableEntity && !_isGroupExempt` and `_entityAreaId === areaId`,
     the same filter as `_roomLights`: an area is an implicit selection.

The label is the room tap's wording: areas only gives `"<names joined ' + '> selected, n lights[, k
skipped]"` (room names from `_roomName`, the area's own name for the fallback, `k` the matched
rooms' exempt members); any light id in the value gives `"n lights selected"`.

Two refactors share code with the caption: `_entityAreaId(id)` (the entity's area, else its
device's) now sits under `_entityAreaName`, with identical behaviour; `_roomAreaRanking(room)` is
`_roomName`'s counting keyed by AREA ID, with the same sort and tie order (the area whose light comes
first in the room), counting only areas the registry still has, with a name. **Keep the two in
step**: a change to `_roomName`'s rule without `_roomAreaRanking` makes the default pick a different
room from the one whose caption names the area. (One difference by construction: `_roomName` groups
by NAME, the ranking by ID, so two areas sharing one name rank separately here.)

**Applying: `_applyDefaultSelection(res)` does what a quick room TAP does** (`_commitRoomPress`).
When the ids differ from the selection: `_lastTap = null`, `_lastRoomTap = {id: lastRoom.id, t: 0,
key}` (null without rooms), `_commitSelection(ids)`, `_announce(label)`. `t: 0` means the next real
tap is never read as a 350 ms repeat, and the `key` makes a one-light room outline through
`_coveredRooms`' `_lastRoomTap.key` rule. When the ids ARE the selection already (perhaps picked by
hand) and they are a room, it only sets `_lastRoomTap` and runs `_syncRoomVisuals`, so it reads as
the room. No `_flashRoom`: a flash acknowledges a hand, and nobody gestured. An empty result leaves
the selection alone. Either way `ds.appliedKey = _selKey(_selectedLights)` afterwards, and
`ds.appliedSel` says whether that selection is the DEFAULT's: true when it selected something,
otherwise whatever it was before (an empty result only records the user's selection). Everything
visible follows from the one funnel: `_commitSelection` -> `updateLights` -> markers, `_syncRooms`'
full path (the outline), the `.cf-room` caption and `_placeFloatingControls`, whose
`_roomPlacementBox` puts the floating panel beside the room (§4a), and `_dropStaleFloatingPos`
treats the default like any other group (a hand placement made for this group survives, any other is
retired, §7). The Chrome harness compares the open with a REAL mouse tap on the same room: same
selection, outline, panel target, caption, announcement and `_lastRoomTap` key.

**The state machine.** One request slot, `ds.want`, ranked `follow` (1) < `open` (2) < `idle` (3)
(`_dsRequest`); a lower request never replaces a higher one. An open records `ds.openKey`, the
selection key when it was asked for. An idle return keeps what it outranks in `ds.under` (what it
replaced, or a lower request that arrives while it waits, the highest kept), because a hand on the
card can still cancel it (`_dsActivity`, below), and then whatever was waiting underneath, an open
with its own key or a follow, is pending again (DR3b). Every path that consumes or drops a request
clears both.

- **`_dsKick`** coalesces a `_dsTryApply` onto the next frame and then a task of its own (the room
  warm-up's pattern, so a first load cuts its rooms after the first paint, never inside it), with a
  250 ms timeout backstop for a hidden page. It is free when nothing is pending, which is what lets
  four hot paths call it on every pass, each the moment something a waiting request needs may have
  arrived: `_onCanvasGeometryChanged` (first line), the canvas ResizeObserver after `_syncRooms` /
  `_placeFloatingControls` (the first real box), the end of `_repaintCanvasLayers`, and the end of
  `_renderAll` (mode exits). Also the host pointerup / pointercancel listeners, `_dsOnResult`,
  `_dsInputsChanged`, `_dsConfigure` and `_dsOnConnect`. Nothing inside `updateLights` or
  `_syncRooms` kicks, so there is no re-entry.
- **`_dsTryApply`** needs the card connected with `_hass`, `_els.canvas` and a value, and no live
  gesture (`_dsGestureLive`: `_dragState`, `_selectionStart`, `_selectionBox`, `_roomPress`,
  `_pendingTap`, `_activeSliderGesture`, `_editPositionsMode`, `_wallEditMode`, or the floating
  panel `.dragging`). NOT `_moreInfoOpen`: HA closes its more-info dialog without telling the card,
  so that flag can stay up for good, and an idle return it blocked would never come. For a template
  the value is `ds.result`, and only when `resultSubKey === wantKey` (rendered for the variables in
  force now). An `open` is DROPPED when the selection key is no longer `openKey` (the user chose
  before the default could resolve: theirs stands); a `follow` is dropped when touched. Then the
  resolution; not ready leaves the request pending, and whatever was missing kicks it again.
- **Touched is derived, never stored**: `_dsTouched()` is `_selKey(_selectedLights) !==
  ds.appliedKey`. None of the ~15 selection mutation sites reports itself, and none needs to. Before
  the first application `appliedKey` is undefined, so the card counts as touched.
- **Open** (`_dsOnConnect`, in `connectedCallback` after `_releaseHeldHass()` and before
  `_repaintCanvasLayers()`): the first attach (`!ds.seen`); a re-attach whose page address
  (`_pageUrl()`: `location.pathname + location.search`, no hash) differs from the one recorded at
  the detach (`ds.detachedUrl`, set by `_dsOnDisconnect` with `ds.detachedAt`), which is the view
  being left and navigated back to: HA's `navigate()` pushes the new address BEFORE the router
  takes the old view off the page, and the back button changes it before `popstate`, so the
  detach records the address navigated TO and the re-attach sees the card's own; or a re-attach
  after a detach of `DEFAULT_SELECTION_REOPEN_MS` (10000) or more without one (a conditional card
  shown again, anything that does not navigate). Any other detach is HA MOVING the card and keeps
  the user's selection (D4d, DR5, P2): a sections rebuild is a disconnect and a connect in one task
  (§8f), but a masonry re-layout (`_createColumns` on a column-count change or an edit-mode toggle)
  removes every column and re-inserts the cards one by one across `await`s of each card's
  `computeCardSize` (up to 500 ms each), so a card late in a slow view can be off the page for more
  than a second. The first build counted any detach of 1000 ms or more as an open and threw the
  user's selection away there (review finding; emulated, not measured on a real view). An open
  resets the idle clock and forgets a Kiosk sleep this card saw before it went away (`sleptAt`).
  When want is `open` and either `room_tap` is off or `_roomCache.model`
  exists, it applies SYNCHRONOUSLY, inside the attach task and before the repaint, so no frame shows
  the selection the card was left with: a re-attach has its room model and, for the same variables,
  its cached result. Otherwise it kicks (a first load: post-paint, D4a). A setConfig with a changed
  value is an open as well.
- **Kiosk wake.** Inside Kiosk Satellite (facade present when the listeners go on), window events
  `kiosksatellite:screensaverstart` / `:screenoff` record `ds.sleptAt` (the FIRST of them: a
  screensaver followed by the screen going off is one sleep, counted from its start) and
  `kiosksatellite:screensaverstop` / `:screenon` are an open, only after a sleep this card saw and
  only when it lasted `KIOSK_WAKE_MIN_MS` (1000) or more (shorter is a blink). A wake with no
  recorded sleep is not an open: the second event of a screenon + screensaverstop pair, or a card
  attached during the screensaver, which has had its open already (the first build re-applied the
  default there, over a choice made in between; verifier finding, DR6). The app hides its screensaver freeze from
  `visibilitychange` (the page keeps reporting visible), and when the map IS the view the app
  returns to, nothing re-attaches the card, so these are the only "opened again" signals there.
- **Page visibility is NOT an open**: switching desktop tabs is not opening the map. The visible
  branch of `visibilitychange` calls `_dsIdleCheck()`, which fires an idle return that came due
  while the hidden page's timers were throttled.
- **Idle.** `_dsIdleMs()` is the idle in ms, 0 off. `_dsArmIdle` keeps ONE timer due at
  `lastActivity + ms`, never in the editor preview (`_isInsideEditorPreview`). Activity
  (`_dsActivity`) moves `lastActivity` and arms a timer if none runs, the
  `_armFieldScratchRelease` pattern, so a press costs a clock read. `_dsIdleFire`: early, it
  re-arms for what is left; with a gesture live it counts as activity and waits a full period;
  otherwise `idle` + kick. An idle return applies whatever happened since, a cleared selection
  included. Once it has fired no timer runs until the next activity: a tablet goes back once, not
  every N seconds. The request waits a frame (the kick), and a hand that lands in that frame
  restarted the idle clock, so `_dsActivity` also CANCELS a pending `idle` (`want = under`) and
  re-arms: the return comes a full period after that hand. The first build kept the request as
  "held by a live gesture" and applied it at the pointerup, replacing the tap the same press had
  just made (review finding, DR3a).
- **Activity and the gesture re-try are host listeners** (`_dsListen`), capture phase and passive:
  `pointerdown`, `wheel`, `keydown` (activity), `pointerup`, `pointercancel` (activity plus a kick,
  which is what retries a request a gesture held back). They go on whenever the option is set, idle 0
  included, and come off on disconnect and teardown, with the Kiosk window listeners.
- **Template change** (`_dsOnResult(result, key)`; undefined is stored as null): it stores
  `result`, `resultKey` (JSON) and `resultSubKey`. A pending request just kicks. Otherwise a CHANGED
  result is followed (`follow` + kick) only while untouched; touched, it is only stored, and the
  next open or idle return uses it. An empty result is consumed like any other and records the
  current selection as applied, so a template whose real answer arrives later (a kiosk area that
  was not known yet) is still followed.
- **Registry and user changes** (`_dsOnHass`, in `set hass` right after `_holdHassWhileUnseen`,
  so a detached card does not run it): four identity compares, `hass.user`, `devices`, `areas`,
  `entities`, each a new object only when it changes. A change calls `_dsInputsChanged` (ensure the
  subscription, kick). It never reads `hass.states`, so an ordinary state update costs a card with
  the option one boolean and four compares, and a card without it one boolean.
- **Rooms cut again** (`_dsRoomsChanged`, called by `_roomModel` when it REPLACES an existing
  model: a new plan shape, such as the image's ratio landing or a canvas whose width settled with
  no `aspect_ratio`, new walls or dividers, a light moved or its selectability changed). A default
  nobody has touched since it was applied, with no request pending, is asked again as a `follow`:
  room ids are renumbered and membership can change, and a selection left over from the old cut
  is no longer what a tap selects (DR2c). The same-content rebuild a setConfig causes re-resolves
  to the same ids and changes nothing. Pending requests are skipped (they resolve on the new cut
  anyway), which is also what keeps it quiet when the resolution itself builds a model.
- **Disconnect** (`_dsOnDisconnect`, after `_unsubscribeTemplates`): `detachedAt`, `detachedUrl`, unsubscribe
  (the result stays), cancel the kick, clear the idle timer, remove the listeners, leave the probe's
  waiters. The connect path rebuilds all of it, which is §8f's rule for anything teardown destroys.

**Interactions.**

- `default_entity` is unchanged and independent: it names what the controls act on with NOTHING
  selected. Any selection beats it, the default's included, and it still stands in when the default
  resolves empty or the user clears.
- `group_exempt`: an area leaves exempt lights out, through the room's `selectable` or
  `_areaLights`; a light named by id is selected anyway (§4, "explicitly naming the light wins").
- Editor preview: applies on open, so the author sees the template working (HA re-creates the
  preview card on every keystroke), but never returns on idle, and never applies during edit
  positions or wall mode (the gesture check).
- Multiple cards: per-card state; only the Kiosk probe is shared.
- Escape, a tap on empty floor, any selection: ordinary user changes, i.e. touched. The idle return
  undoes them.
- The keyboard (`_handleKeyDown`, a DOCUMENT listener). Its guard for Ctrl/Cmd+A, Escape and
  Ctrl/Cmd+Z / Y treated "a selection exists" as "the user engaged the card", and the default makes a
  selection exist from the moment the map opens, so the first build took Ctrl+A (preventDefault:
  the page's own select-all stopped working), Escape (closing an HA dialog cleared the map) and the
  undo chords from the whole dashboard without anyone touching the card (review finding, DR1a).
  Now `ownSelection` is `size > 0 && !(this._ds && this._dsOwnsSelection())`: a selection the
  default made (`ds.appliedSel`) and nobody has changed does not engage the card; with focus inside
  it (`isOurCard`) the keys work as always. Without the option it is `size > 0`, as before. And the
  Escape clear and Ctrl+A call `_dsActivity()`, because the host keydown listener never sees a key
  pressed with focus elsewhere, so an idle return could overwrite a Ctrl+A made a moment earlier
  (DR1b).
- Kiosk Satellite's "Filter dashboard updates" drops only `subscribe_entities` change diffs for
  entities not on the view; `render_template` events, registry results and `*_registry_updated`
  events pass untouched, and a light id written inside the template string is scanned into the
  view's allowlist like any id in the config.

**Editor**: two rows under Interaction, directly after "Tap a Room to Select It" (`cfgRoomTap`):
`cfgDefaultSelection` (an `input-row` text field, placeholder `{{ kiosk_area }}`, its sublabel
listing the forms and variables) and `cfgDefaultSelectionIdle` (an `option-row` number field, min 0,
max 86400, step 5, placeholder "Never"). `_setDOMValues` shows a YAML list as `a, b` (the card reads
the comma string the same way) and the idle as `default_selection_idle || ''`. Both bind through
`_bindTextInput` / `_bindNumberInput`, which fire `config-changed` themselves, and both DELETE their
key when empty (idle also at 0); the text is stored as typed, a template verbatim; the idle goes
through `normalizeSelectionIdle`, and the setter writes the saved value back into the field (the
clamped seconds, or empty for "Never"), because HA's echo of the config does not redraw it: typing
3 used to save 5 and keep showing 3 (verifier finding, DR8). A list from YAML stays a list until the field is edited. The
markup is part of the one editor template literal, so `editor-structure.test.js` (§8h) covers it.

**Tests** (synthetic ids and names only):

- `.harness/default-selection.test.js [card.js] [baseline.js]`, node, on the shipped file with the
  real `connectedCallback`, `disconnectedCallback`, `set hass`, `setConfig`, room model and
  `_commitRoomPress`, a fake clock, and the DOM-heavy leaves (`updateLights`, `_renderAll`, the
  field, placement) recorded: D1 normalizers, D2 resolver (id / name / alias, id beats name,
  primary vs secondary room, two rooms, the no-room-tap fallback, light ids, not ready), D3 equal to
  a tap (one-light room outlines, the next tap clears instead of repeating), D4 when it applies
  (post-paint first open, same-task move keeps the user's choice, navigating away and back applies
  synchronously, a dropped open, idle expiry / push-out / gesture deferral / restore after a clear,
  0 = never, none in the preview, D4m the Kiosk wake), D5 follow / no follow when touched, D6 the
  subscription (params, generation guard, renewal only when variables change, errors), D7 Kiosk
  identity (name / name_by_user / case / IP, the same-named decoy, ambiguity, one shared probe,
  timeout then a late answer, one retry), D8 cost (200 irrelevant updates resolve and schedule
  nothing; `hass.states` is a Proxy whose `ownKeys` trap throws), D9 editor rows, D0 a card without
  the option (with a baseline, D0b compares the whole lifecycle trace), and DR1-DR8, one case per
  finding of the review round (DR1a/b the keyboard and its activity, DR2a/b/c the provisional plan
  shape and the re-cut, DR3a/b the idle request a press cancels, DR4 a late event of an earlier
  state's subscription, DR5 a detach without navigation for up to 10 s, DR6 the Kiosk wake without a
  seen sleep, DR7 the area token order, DR8 the idle field); each fails on the first build except
  DR2b, a guard for the new wait. A navigation is `leave()` / `comeBack()`, which set
  `global.location.pathname` around the detach. 68 cases; on v1.60.0 all but five negative ones fail.
- `.harness/default-selection.html` with `.harness/default-selection-drive.mjs [card] [baseline]`,
  headless Chrome over CDP (own profile and port, in-process server, rAF shimmed to 16 ms; writes
  `default-selection-results.json`): P0 a card without the option against the baseline (markup,
  listener add/remove counts through mount, tap, detach, move and 20 updates, no
  `subscribeMessage`), P1 the open against a real tap, P2 a 1.5 s detach on the same address keeps
  the user's room, navigating away and back (`leaveView()` / `backToView()`, `history.pushState`
  around the detach) re-applies it in the attach task, and a same-task move keeps it,
  P3 the idle return pushed out by a wheel, P4 the template (nothing before the first result,
  follow, no follow when touched, 50 updates open no subscription, a re-attach re-subscribes and
  applies the cached result in the attach task), P5 outside / inside Kiosk Satellite (its own device,
  not the decoy) and the screensaver wake, P6 the editor rows; 35 checks, 0 console errors.

**Not verified against the real thing**: the HA `render_template` round trip (stubbed; the message
shape and error behaviour come from HA core's source), that a real `getDeviceInfo().name` equals the
HA device `name` (from the app's source, not hardware), that the screensaver events fire on a
device, real touch timing, and the two editor rows inside HA. Known limits: a gesture flag that
never clears keeps putting the idle return off; typing a template in the editor subscribes once per
partial template (each distinct error warned once); a plain browser whose map is its home view gets
no "open" on wake, only the idle return.

---

## 5. Service Calls

All `light.turn_on` calls are routed through `_getServiceTargets(controlled, capability)`, which:
- filters to `light.*` entities (no `light.turn_on` on switches/scenes),
- skips unavailable entities,
- intersects with `supported_color_modes` for `'rgb'` / `'color_temp'` / `'brightness'`.

The result is sent in a single batched call (`entity_id: [array]`) so platforms (Hue, Z2M, deCONZ) can sync the bulbs together. Promise rejections are logged via `console.warn` rather than swallowed silently.

**A group selected with its own members reaches each light once** (v1.60.0). `_planGroupedDispatch(controlled, capability, effectName)` first runs `_dropGroupCoveredMembers(list, capability)`, which leaves out every light a SELECTED light group already commands. Members come from `_lightGroupMembers(id)`: an HA light group's `attributes.entity_id`, else the Z2M group's registry members (`_zigbeeGroups`), followed through nested groups to depth 3. Three rules keep it from dropping anything that needs its own call:

- Only a group the call will actually command covers anything: `_getServiceTargets([group], capability)` must keep it, so a colour call that drops a white-only group still sends its members their own colour.
- Only `light.*` groups. A `scene.*` carries `attributes.entity_id` too, but activating a scene takes no colour, so its lights keep their commands.
- Two groups that each contain the other cover neither.

Z2M groups the planner picks go out as one groupcast each, and their members are left out of `uncovered` as before. `_toggleSelection` dispatches `plan.uncovered` whether or not a group was picked, so a toggle does not reach a member twice, while its on/off DECISION still reads the full selection, members included (a partly-on group still turns on). Upstream's 7742da4 deduped by editing the selection instead, which also changed what scenes' lights were sent and what the power decision read, so it was not ported. `.harness/group-dispatch.test.js` pins all of it with synthetic ids.

`_toggleEntity(entity)` handles tap-toggle: domain-aware (`scene.turn_on` for scenes, `switch.turn_on/off` for switches, etc.), and skips unavailable entities.

---

## 6. Capability Helpers

- `_isEntityAvailable(id)` — `state` is not `unavailable`/`unknown`/null.
- `_getControlCapabilities(controlled)` — union of `supported_color_modes` across the controlled lights; returns `{rgb, color_temp, brightness, anyLight}`. Decides WHICH bars exist (§7b) and dims the presets that have no target.
- `_getServiceTargets(controlled, capability)` — filters for service calls.

---

## 7. Color Picker (bars)

Four bars are the whole control surface, in an L: **brightness** standing upright on the left, and a
column of **hue** (the spectrum), **tint** (saturation, directly UNDER the colour it modifies) and
**temperature** (the warm-to-cool ramp) to its right. Saturation sits below hue because it modifies
what the bar above it picked. Nothing in the code keys off bar order -- there are no nth-child rules
and every consumer fetches by id -- so the order is a markup decision, but it does set tab order, and
the DOM order (brightness, then the column) matches the left-to-right reading order. They replaced
both the colour wheel AND the separate brightness/temperature sliders, so `.slider` and its rules are
gone from the card's stylesheet - the editor has its own copies and is unaffected.

**Brightness stands up because it is not a colour axis.** The other three pick WHAT the light emits
and read along their own axis; brightness picks HOW MUCH, which every physical dimmer puts on a
vertical axis with more at the top. Lying flat among the others it read as a fourth colour choice --
the same misreading its solid, ramp-less track already existed to prevent.

The layout is one flex row with `align-items: stretch`, and that IS the "same height as the other
three": the brightness slot is a flex item, so it takes the column's height with no arithmetic. Do not
compute `3 * var(--color-bar-h) + 64` instead -- the `@container` rules re-pad the slots at narrow
widths and a hard number would desync exactly there. For the same reason the slot's WIDTH comes from
`--bar-slot-pad`, a token those breakpoints set instead of setting `padding` directly; the column is
then exactly as wide as the other bars are tall (34 + 7 + 7 + 2 = 50 at the default).

**Two heights, both deliberate.** The SLOT matches the column's border box (166px at the default); the
BAR inside it is `100cqh`, which container query units resolve against the CONTENT box, so 150px. That
is not a discrepancy to fix -- 150 is exactly the span from the top of the hue track to the bottom of
the temperature track, so all four tracks line up as one block. Measured at bar heights 12, 34, 60 and
120: thickness always matches, ends always align.

**It is `transform: rotate(-90deg)` with `width: 100cqh`, not `writing-mode: vertical-lr`.** A rotated
input is still a horizontal input in its own box, so every track and thumb rule keeps meaning what it
says -- `height` is still the track's thickness -- and the brightness bar is the one bar with nothing
to re-orient anyway, its track being a flat colour rather than a `90deg` gradient. writing-mode would
swap the physical axes and, because vendor pseudo-elements cannot share a selector list (see the two
traps below), that is six rules becoming twelve. It also needs Chrome 121 / Safari 17.4 / Firefox 132,
which a wall-mounted iPad on an older iPadOS does not have, and **it cannot be feature-detected**:
`@supports (writing-mode: vertical-lr)` is true in every engine that does vertical TEXT, so an engine
that ignores it on the control fails silently and horizontally. `container-type: size` + `cqh` is not
a new floor -- `.canvas.plan-quarter` already depends on it, for the same "say the other axis" reason
(section 8d). Verified detached: HA sets config and hass before appending, and the bar is 34x150 in
the same task as the append, never the viewport-length box a container-less `cqh` would fall back to.

`direction: ltr` is pinned on the input because `rotate(-90deg)` maps its inline start to the BOTTOM
of the screen; inherit `rtl` from an Arabic or Hebrew dashboard and the bar runs upside down. Which
SIDE the column sits on is a different question and is deliberately left to the document, so the row
mirrors with everything else.

The brightness bar doubles as the preview: its track is painted with the ACTUAL averaged colour, not
the two colour bars' reconstruction, because a dim or warm-white light has a value they cannot express
with V pinned to 100. It deliberately carries no ramp - a dark-to-colour gradient would read as a
second colour control rather than a brightness axis.

**Orientation is MEASURED, never inferred.** `_applyPointerValue` and the gesture's cross-axis abort
both ask `rect.height > rect.width`. The box is the one thing that cannot disagree with what the
browser actually drew, so the test is automatically right for the three horizontal bars, right for the
turned one, and still right on an engine that declined to turn it -- where keying on the id would read
`clientY` against a 34px height and pin every press to an end of the range. The stylesheet and the
pointer maths never have to be kept in step because only one of them decides. `getBoundingClientRect`
returns the TRANSFORMED box, so the vertical branch reads `rect.height` as travel with no un-rotation
anywhere, and it measures DOWN from `rect.bottom` because up means more.

**`BAR_THUMB` is why the bar reaches its own ends.** A range's value does not run the full width of
the box: half a thumb parks at each end, so the centre travels `length - thumb`. That subtraction used
to be a hardcoded 26, with a comment pointing at a `--slider-thumb-size` that does not exist anywhere
in the file -- a leftover from the deleted `.slider` era, while the bars' thumb is 9px. On a 464px
horizontal bar the error is 5.6% of the travel; on the 150px vertical one it is 15.7%, and at
`color_bar_height: 12` it would be 31%, most of it dead space at the two ends you most want to reach.
The constant is now interpolated into both thumb rules, so the number the JS subtracts is by
construction the number the CSS draws. Measured after: a press 2px from either end yields exactly 1
and exactly 255, and the midpoint yields 128.

**The cross-axis abort is not a scroll hand-off**, whatever its old name suggested. The bars carry
`touch-action: none`, so the browser has already declined to scroll the sequence before the first
`pointermove` arrives and releasing capture cannot give it back. All that branch does is put the value
back when the hand was evidently going somewhere else -- so it is mirrored onto whichever axis the bar
runs across, not flipped in place. Verified: a sideways swipe on the vertical bar reverts and sends
nothing; a swipe along it follows the finger.

A second pointer on a live bar is now ignored rather than overwriting the single closure `state` --
newly reachable, because brightness and hue sit side by side under one hand.

`.harness/vbar.html` pins the shape and the gestures: that the brightness input's box is taller than
it is wide, that it sits left of all three, that its slot equals the column's height and its track
spans hue-top to temp-bottom, that a sweep runs 1..255 monotonically from the bottom up, and that a
cross-axis swipe reverts while an along-axis one follows.

`brightnessSlider` and `temperatureSlider` KEPT their ids when they moved into the bars, so every
existing consumer (`_updateControlValues`'s sync, `_bindSliderGesture`'s commit, `_scheduleSliderCommit`,
`_applyTemperaturePreset`) keeps working untouched. They still take the `disabled` property
individually, but what the user sees is §7b: an unsupported bar is removed, not muted.

**The temperature bar's range is `temperature_range` or `temperature_min` / `temperature_max`, and
the editor's two rows show what the card uses** (v1.60.0). setConfig reads `temperature_range` as
`[min, max]` or `{min, max}` and lets an explicit `temperature_min` / `temperature_max` win over it.
The editor's `_temperatureBounds()` mirrors that inline code line for line (the card has no helper
to call), and `editor-fields.test.js` checks the two agree. `cfgTempMin` / `cfgTempMax` ("Min
Temperature (K)" / "Max Temperature (K)", placeholder "Auto") are filled from it, so a card
configured with `temperature_range` no longer shows two empty rows. Their writer, `editTemp`, takes
a cleared row (null) or 1000-10000 K: it writes both bounds as the two keys, deletes an empty one
(Auto is an ABSENT key; v1.59.0 saved `temperature_min: null`), and deletes `temperature_range`,
which the keys already win over and which would otherwise come back the moment a key was cleared,
so clearing could never reach Auto. Any other value is a no-op, and both rows re-show the bounds
the card uses (v1.59.0 saved null for it).

### 7b. The picker is shaped by what the selection can obey

**A bar no controlled light can obey is REMOVED, and what survives decides the layout.** Driven from
`_updateControlValues`, entirely by classes on `.color-bars`, because `updateLights` is
non-destructive and only `_renderAll` writes markup — the same constraint that made the switch-only
surface a class toggle rather than a re-render (§7a).

| selection | bars | brightness |
|---|---|---|
| `['brightness']` | brightness | **flat** |
| `['color_temp']` | brightness, temperature | **flat** |
| `['hs']` / `['rgb']` | brightness, hue, saturation | vertical |
| `['rgb','color_temp']` | all four | vertical |
| no `supported_color_modes` | all four | vertical |
| `['onoff']` | none — switch-only (§7a) | — |

Counted in BARS, not capabilities: hue and saturation are one capability and two rows, and the
layout question is how many rows there are. **Three or more and brightness stands upright; fewer and
everything lies flat.** The vertical bar's whole justification (§7) is that it spans the three
horizontal ones — with one left it would be a tall bar next to a short one, which is just a tall bar.

`flat` is expressed by REMOVING `.vertical` from the slot and the input, so both fall back to the
same base rules every horizontal bar already uses; the only CSS the mode needs is
`.color-bars.flat { flex-direction: column }`. Measured round-tripping a 1-bar and a 4-bar selection
three times each: 504x34 flat, 34x150 upright, byte-stable in both directions — which is the test
that matters, because the upright bar's length is `100cqh` against a slot that is only a size
container while it carries `.vertical`.

Hiding uses marker classes (`slot-brightness`/`slot-hue`/`slot-tint`/`slot-temp`) rather than
`:has()`, which needs Safari 15.4 — the same older wall tablets that drove the
rotate()-over-`writing-mode` decision. `.hide-col` hides `.color-bar-col` itself when all three of
its rows are gone, or its 8px gap outlives its content.

**With NOTHING controllable the picker keeps its full form and mutes as a block.** `shape` is
`caps.anyLight && barCount > 0`, so an empty selection on an `always_show_controls` card, or a
selection of unavailable entities, looks exactly as it did before — collapsing to a bare presets row
is a worse answer to "nothing is selected" than a dimmed picker, and it would resize the panel every
time the selection emptied.

**The bug this replaced.** `.color-bars.disabled` carries `pointer-events: none` over every bar in
the block, and it was applied on `!caps.rgb` — i.e. to EVERY non-RGB bulb. So a plain dimmable light
had a perfectly good brightness bar sealed under a dead block. Reported as "the brightness slider
does not work for brightness-only bulbs"; reproduced on the exact reported attributes
(`supported_color_modes: ['brightness']`) by hit-testing rather than by dispatching at the element —
a press at the bar's own coordinates returned a `div`, never the input, with `input.disabled ===
false` throughout. **Dispatching a PointerEvent AT an element bypasses hit-testing and would have
passed**; only `elementFromPoint` at the press coordinates caught it. The class now means the one
thing it can mean honestly: there is no light here to control.

Presets are deliberately untouched: `.no-rgb-support` / `.no-temp-support` still DIM the colour and
temperature presets rather than hiding them, because a presets row that changed length would reflow
the panel on every selection change.

`.harness/caps-bars.html` holds it: `repro` (the reported bulb, with the hit test), `shapes` (eight
capability combinations plus the empty selection), `everyBarWorks` (a real drag on every surviving
bar in both layouts), `roundTrip`, `widths` (320/400/560/900, checking nothing overflows the panel)
and `floating`.

The numeric readouts (`brightnessValue` / `temperatureValue`) had no elements since the bars
replaced the sliders, and their element-guarded writes were deleted in v1.60.0. Bringing a readout
back means adding both the element and its write.

## 7a. Switch-only selections

When every controlled entity can only be switched on and off, the four bars are replaced by one
segmented **Off | On** control. `_isSwitchOnlySelection(caps, power)` is the whole test, and it is
true exactly when the capability union is empty and there is something toggleable.

**The union IS the "unless grouped with capable lights" rule**, and it was already there.
`_getControlCapabilities` ORs `supported_color_modes` across the selection, so one dimmable light
answers `brightness: true` for the group and everyone keeps the bars. Nothing had to be written for
that half of the request. A light with NO `supported_color_modes` counts as fully capable -- that
fallback is deliberate and predates this, so a legacy integration keeps its controls rather than
losing them to a missing attribute. Verified: on/off + dimmable, on/off + rgb and on/off + legacy all
render bars; on/off alone, a bare `switch.*` and a single on/off light all render the segment.

**Both surfaces are always in the markup, swapped by a class.** `updateLights` is deliberately
non-destructive -- only `_renderAll` writes markup -- so re-rendering the panel to exchange two
surfaces on every selection change would throw away in-flight gestures and every bound listener for
the sake of a `display` property. `switch-only-mode` on the controls container hides the bars, the
power toggle and its separator; the segment and its note are hidden without it. Every consumer of the
bar ids is already element-guarded, and the ids stay in the DOM regardless, so nothing downstream
needed to learn about the mode.

**The power toggle goes with the bars**, because the segment IS the power control and two of them in
one panel is one too many.

**The two buttons name a DESTINATION, they do not toggle.** `_toggleSelection` gained an optional
`forceOn`; left undefined it keeps the any-off -> all-on rule the power button and the Space key
want. That matters precisely in the mismatched case, where "toggle" has no honest meaning -- the same
reasoning that makes a long press ADD rather than toggle (section 4). Each press is one batched call
per domain: `light.turn_off {entity_id: [a, b, c]}`.

**One height in all three states, which is the whole reason this shape was chosen** over a button
that grows into two when the group disagrees. The note line is therefore always present and always
factual -- `2 on, 1 off` when mismatched, `3 selected` otherwise -- rather than appearing only on
disagreement, which would undo it. Measured: panel 131px at all-on, all-off and mismatched, segment
600x54, buttons 293x44 (44px because a wall-mounted tablet is the target and a fingertip is nearer
40px across than the 24px minimum). Since v1.60.0 a presets row with no presets is hidden in this
mode (§1), so a selection with no presets or script buttons loses that row's 12px gap: 119px instead
of 131px, still the same in all three states.

**`show_power_button` governs the small round toggle in the presets row and NOTHING else.** It was
briefly read by `_renderSwitchOnly` too, on the reasoning that a user who hid the round button did not
want a bigger one. That shipped in v1.40.0 and was reported as "doesn't seem to work": a
`show_power_button: false` card with a switch-only selection showed no control at all -- the bars
correctly gone, the segment never rendered, just a grip and the presets row. Reproduced by measuring
the panel against the reporter's screenshot: 420x85 with the setting false, 420x175 with it true,
and theirs was the former. A selection that can ONLY be switched has to offer the switch; hiding an
optional convenience button is not a request to be left with nothing. The setting now reaches only
`_renderPowerToggle`, and `.harness/switch-only.html`'s `reportedShape()` asserts both values of it
produce the same panel.

**Every colour in this control is derived from `--text-primary`, not from a surface token**, and that
was found by measurement rather than by looking. In `theme_mode: auto` -- the DEFAULT --
`--surface-tertiary` is `color-mix(--surface-primary 90%, --text-primary)` while the panel it sits on
is `--surface-elevated` at 87/13: the same two colours three percent apart. The fixed `dark` and `light`
palettes collapse identically and are not a special case: `dark` puts
`--surface-tertiary` `#1a1a1a` on a panel compositing to about rgb(19.5), which is 1.06:1. Against a
realistic HA dark theme the track measured **contrast 1.00 against the panel** -- the control had no visible extent
at all, and a hairline `--border-subtle` at 6% alpha did not rescue it. A percentage of
`--text-primary` over `transparent` always differs from whatever is behind it, on any theme, because
it is derived from the one colour guaranteed to contrast with the surface. Measured after, on the reporter's own shape (floating panel,
`show_power_button: false`, two script buttons): border 5.34 in `dark`, 3.26 in `light`, 4.79 in
`auto`, all clearing the 3:1 that WCAG 1.4.11 asks of a component boundary.

**The `color-mix()` declarations carry a plain-grey fallback ABOVE them**, because the fixed `dark`
and `light` palettes contain no `color-mix` anywhere else -- this rule is the first such dependency on
those paths, so `theme_mode: dark` was precisely where the fix could have failed silently on an older
WebView. An engine that does not know the function drops that declaration and keeps the grey; a mid
grey with alpha composites lighter on a dark ground and darker on a light one, so one value serves
both. The BORDER
carries that, not the fill: a wash dark enough to reach 3:1 alone reads as a filled button rather than
a track.

**`font: 500 14px/1 inherit` is invalid CSS and was silently dropped.** `inherit` is a CSS-wide
keyword and cannot appear inside a shorthand, so the whole declaration went, and since a `<button>`
does not inherit `font-family` on its own the labels rendered in UA Arial 13.33px/400 while the rest
of the panel used the HA font. Measured before and after. The card uses separate `font-size` /
`font-weight` properties everywhere else; this rule was the only one of its kind.

The filled half takes `var(--text-primary-color, #fff)` -- Home Assistant's own name for "text that
sits ON the primary colour" -- rather than a hardcoded white, which assumes a dark primary. Against
HA's default `#03a9f4` white measures 2.63:1; the token at least lets a theme say otherwise. (The
power toggle's `.on` state hardcodes `#fff` the same way and has the same weakness.)

Scripts, scenes and effect buttons stay in the panel throughout: they work on switch-only lights and
are often why the lights were selected. `.harness/switch-only.html` pins the height invariant, the
union rule across five capability shapes, the destinations, the mixed-domain batching (a scene in the
selection still fires `scene.turn_on`), the floating panel, `show_power_button: false`, and that the
bars come back working after leaving the mode.

**Script buttons** (`script_buttons`) run a script against whatever the controls are pointed at. They
render as `.effect-preset.script-preset` in the presets row, so they inherit the icon-circle look, the
click binding and the Enter/Space path the other presets already have — the only new code is the
normalizer, the renderer and `_applyScriptButton`.

`script` is a full `domain.service`, so `scene.movie` and `automation.trigger` work as well as
`script.foo`; that is why there is no separate `service` key. The entities go in under `target_key`
(default `entity_id`), which is the variable name the script receives, and `data` merges fixed arguments
underneath. Targeting widens the same way `_applyEffectPreset` does — selection, else `default_entity`,
else every entity on the plan — so a button still does something sensible with nothing selected.
`pass_entities: false` opts out entirely, for a script that takes none.

**The floating controls are draggable, and that is the answer to them being in the way.**
`default_entity` keeps them on screen — it names the light they act on when nothing is selected,
which is only useful if they are there to act — so the fix for "permanently over my plan" is to let
the user move them, not to hide them.

`_bindFloatingDrag` drags by a grip (`.cf-grip`); `.dragged` swaps the anchors for `--cf-x`/`--cf-y`.
Three things are load-bearing. The position is stored as FRACTIONS of the canvas, so it survives a
resize, a column change and a rotation. `_applyFloatingPos` re-clamps on EVERY application, not just on
drop, because the canvas can be a different shape by then. And it is driven from the canvas
ResizeObserver, because `_renderAll` legitimately runs while the card is DETACHED (HA sets config and
hass before appending) and there is no box to clamp against yet.

The box is sized by WIDTH, never by pinning left AND right. A dragged box has to release the right
edge, and the mobile rule used to size it by pinning both with `width: auto` — so dragging collapsed it
to shrink-to-fit, 428px down to 187px. Compression is `@container sle-card` on `.canvas-wrapper`, named
rather than anonymous because `#canvas` becomes a size container itself on a quarter turn and would
otherwise capture those queries.

The grip stops propagation: it sits inside `#canvas`, whose pointerdown currently declines the gesture,
but incidentally rather than by contract. Its Escape swallows too, or one key would both reposition the
panel and clear the selection.

**The height cap on the box is not cosmetic.** `#canvas` clips, and the grip is the
TOPMOST child, so a box taller than the plan loses its own drag handle first — and with it any way to
move the panel off the lights. On an ordinary 1.6:1 plan in a 420px column the box was 321px against a
262px canvas and the grip hit-tested to BODY: the feature was unreachable. It scrolls internally now.
The same reasoning pins an over-tall box to the BOTTOM on restore rather than the top, because the
presets row and power toggle live at the bottom and are what you press.

**And then it had to stop scrolling, because scrolling inside the cap is what the cap costs.**
Reported as "the modal has a scrollbar on it". Measured on a 4-bar picker — 261px of content — it fit
a plan 301px tall and nothing shorter: a 2:1 plan on a 560px card overflowed by 23px, a 16:9 on a
420px card by 67px, a 3:1 by 116px. On a desktop that is a 15px classic scrollbar with arrow buttons,
which also eats the width the cap exists to protect.

Two changes. `CF_VIEWPORT_INSET` took the cap from `calc(100% - 40px)` to `calc(100% - 20px)`: the 40
reserved 20px at EACH end, twice what the automatic placement's own `EDGE` needs, and all of it came
out of the picker. At 20 the anchored box's top lands exactly on the plan's top edge and a placed one
keeps its `EDGE` of 10, so the grip is on screen either way.

Then `_fitFloatingControls` trims what is left. Everything about a bar's size hangs off ONE variable —
`--color-bar-h` drives the track, the thumb, the slot's padding box and the upright bar's `100cqh`
length — so the whole fit is: turn that variable down until the panel stops scrolling. Chrome first:
the `.tight` class trims the panel's VERTICAL padding and gap (never the horizontal, which the width
`@container` rules own and take down to 7px — a shorthand here would outrank them and push it back
out to 14 exactly where the box has least room). Bars only if that is not enough, floored at
`BAR_H_MIN = 16`, which with the slot's padding is still a 32px row.

**THE BROWSER DECIDES, NOT ARITHMETIC — and this cost a release to learn.** The first version was a
model: sum the panel's chrome, solve for the height available, write the answer. Every measured case
agreed with it, and the reporter still had a scrollbar: *"It is the right height, but the scrollbar is
still present."* A model can be wrong about a containing block, a fractional rect, a row that wraps at
a width the harness never tried — and it cannot be argued with from inside the card.

`scrollTop` can. Pushed past the end it comes back as the exact distance the box can scroll, which is
precisely the question a scrollbar answers, and it is a double. **`scrollHeight`/`clientHeight` cannot
be used for this: they are integers**, so a fraction of a pixel of overflow reads as zero and still
paints a bar — which is both a plausible shape for the report and the reason the harness's own
"`overflowBy: 0`" was not evidence of anything. Every overflow check in `caps-bars.html` was moved to
the `scrollTop` probe for the same reason.

So the whole chrome model went, and with it `CF_VIEWPORT_INSET`'s second job as a fit budget: it is
the CSS cap and nothing else now, so the cap and the fit cannot drift into a scrollbar nobody can
explain. What is left is: restore the authored shape, ask, apply `.tight`, ask, then step
`--color-bar-h` down by `ceil(overflow / rows)` and ask again.

| plan | before | after |
|---|---|---|
| 2:1 @ 560 (canvas 280) | scroll +23 | fits, bars still 34 |
| 16:9 @ 420 (canvas 236) | scroll +67 | fits, bars 27 |
| 2:1 @ 420 (canvas 210) | scroll +93 | fits, bars 18 |
| 21:9 @ 560 (canvas 240) | scroll +63 | fits, bars 28 |
| 16:9 @ 560 (canvas 315) | fits | unchanged — no `.tight`, bars 34 |
| 3:1 @ 560 (canvas 187) | scroll +116 | scroll +16 |
| 4:1 @ 700 (canvas 175) | scroll +128 | scroll +28 |

The last two are letterbox plans too short for a 4-bar picker at any usable size; they keep a
scrollbar, now `scrollbar-width: thin` at 10px rather than 15. Deliberately NOT hidden — content
really is cut off there, and saying so is the point. `controls_below` is the answer for a plan that
shape.

**NOT ALL OVERFLOW IS HEIGHT, and the fit had to learn that the hard way.** The reporter came back
once more: the panel was the right height and the scrollbar was still there. Their numbers settled it
in one read — `canScroll: 8.89` on a panel whose parent was 2681px tall, so the `max-height` cap was
nowhere near it, and whose children summed to exactly its own height. Nothing was too tall; something
was hanging BELOW.

**The preset hover labels.** `.effect-label` and `.temp-label` are `position: absolute;
top: calc(100% + 2px)` with `opacity: 0` — invisible, out of flow, and still counted in their scroll
container's scrollable overflow, because that is what absolutely positioned descendants do. Hanging
under `.presets-row`, the panel's LAST child, they put ~6px of nothing below its content box.
Reproduced by listing every descendant past the panel's content bottom: the two labels, and nothing
else. They are flipped to `bottom: calc(100% + 2px)` now — overflow above a scroll container's start
is not scrollable, so it costs nothing — with a chip background, because above the button they can
land over a colour bar instead of the panel's own ground. Every one of these buttons also carries a
`title`, so the label was never the only affordance.

**And the fit now refuses to pay for what it does not buy.** Trimming cannot touch an overhang, but it
trimmed anyway: it took the reporter's bars from 34px to 22px and applied `.tight`, chasing 8.9px of
invisible tooltip that was never going to move, and left the scrollbar exactly where it was. Each step
now checks that the overflow actually fell by at least a pixel; if it did not, the height is given
back and the loop stops. `.tight` is reverted on the same rule. Measured with an injected 40px
overhang: bars stay at 34, `.tight` stays off, and it holds across five ticks — where the old code
ground down and stayed down.

**IT STILL TERMINATES, and that is the whole risk of a control that measures itself.** `h` strictly
decreases and stops at `BAR_H_MIN`; each step is sized from the overflow actually measured
(`ceil(overflow / rows)` — a pixel off the track is `rows` pixels off the panel), so the first step is
normally the only one and the remaining three are for what the layout rounds on the way. An upright
brightness bar spans the column rather than stacking on it, so it costs no row and shortening it would
buy nothing; `rows` counts the stack, not the bars.

Above all, **every pass starts by restoring the AUTHORED shape** — `tight` off, the override cleared —
so the decision is never made from its own last result. That is exactly how a control like this ends
up flapping between two sizes tick after tick. Measured on four constrained plans: six `updateLights`
ticks plus a live state change settle on one height, one bar size and one `tight` state each.

Memoized on `_cfFitKey` (plan height, rows, flat, configured height, presets-row height) so the reflow
is paid when the shape changes rather than per tick — but never blindly: the fast path still costs one
`scrollTop` probe, and a panel that can scroll re-runs the fit whatever the key says. A key can fail to
notice something; a scrollable panel cannot be talked out of it.

It runs from the top of `_placeFloatingControls`, after the `.dragging` guard and before a single
placement measurement — it is the one thing that changes the panel's SIZE, and the write-guard below
assumes the size it measures is final. **Only while the panel can be seen: while it is `.visible`, and
until the fade that hides it is over.** A band adds `.selecting` next to `.visible`, never in place of
it, so a band does not stop the fit. When `updateLights` takes `.visible` off a panel that had it, it
opens a fit window (`_cfFitUntil`), because a panel that is fading out is still on screen and the
deselect that hides it can also resize it: with the default effect filters (selected `all`, nothing
selected `any`) the effect presets switch from the selection's pool to the whole plan's, and the
presets row grows mid-fade. Inside that window the fit runs exactly as it always did, so the fading
panel is trimmed and shows no scrollbar. The window is open (`Infinity`) until the SECOND frame after
the deselect, and from that frame it closes `_cfFadeMs(panel)` + 34 ms later (two frames, as the clear
timer allows). It is not counted from the deselect's own task: the fade starts at the first style
flush after that task, and a slow device can push that well past it, so a window counted from the task
closed while the panel was still fading and a later change that grew the panel was not re-fitted
(measured with the deselect task kept busy 200-300 ms: bars stayed 24px with 34px of overflow, where
v1.56 re-fitted to 16px / 10px). Each deselect numbers its window (`_cfFitStamp`), so only the newest
one closes it. In a hidden document rAF does not run, so a window opened there stays open until the
page shows: the fit then runs on every placement in between, as it always did before this change.
After it, a hidden panel is never measured: the idle path returns before reading a rect. The
`updateLights` that adds `.visible` places the panel, and so fits it, in the same pass, before
anything can be seen. A hand-placed box never slides and is re-clamped at its fitted
size as soon as it shows. Fitting an invisible box was the forced layout of every state update with
nothing selected: 3.7 of placement's 4.2 ms per update at 6x.

**So the fit state of a HIDDEN panel is undefined until it shows.** Before the first selection,
`.tight` may be absent where the panel would need it, and a state change while hidden can leave a
stale `--color-bar-h`: neither is visible (opacity 0), and both are recomputed in the task that shows
the panel. A probe or test that reads `.tight`, `--color-bar-h` or the panel's overflow must read them
after `.visible` is set (or inside the fade window), never on a hidden panel. (Also visible in a dump:
the template's trailing space in `class="controls-floating "` survives until the panel is first
fitted, because the fit's `classList.remove` used to normalise it. That has no CSS effect.)

Three more things the live drag owns: `_applyFloatingPos` bails while `.dragging` (every watched state
change calls `updateLights`, including the ones this card just caused, and it would rewrite the position
from the stored fractions mid-gesture); a second pointer on the grip is ignored rather than replacing
the state; and the origin is seeded through the SAME clamp `pointermove` applies, or an over-tall box
jumped the instant it was grabbed.

The `@container` rules sit AFTER the `@media (max-width: 768px)` block on purpose: container queries add
no specificity, so source order is all that decides which wins when both match.

**Bar height is `color_bar_height`** (px, default 34, clamped 12–120). It feeds `--color-bar-h`, which the
track AND thumb rules both derive from, so the thumb stays proportional at any height.

**The floating controls TRACK the selection.** `_placeFloatingControls` offsets the box just clear of
the selection's bounding box, centred on it across the band and clamped inside the plan: the colour bars
belong beside the lights they act on, not at an end of the plan the selection may be nowhere near. (It
used to be a binary `.at-top` flip between the two ends — that class is gone.) `.auto-placed` carries
the result through the same `--cf-x`/`--cf-y` the hand-placed `.dragged` uses. Same mechanism, different
AUTHORITY: a stored hand position short-circuits the whole function on its first line, and the drag
swaps `auto-placed` for `dragged` at the first `pointermove` rather than at `pointerdown`, so the
handover cannot make the box jump the instant it is grabbed.

Four sides are tried in a FIXED order — below, above, right, left — against TWO boxes. `soft` includes
the label band a selected light shows (`_repositionLabels`' `GAP` 8 + `LABEL_H` 21, so `_lightScreenRadius`
has to mirror that function's mobile size clamp); `hard` is the markers alone. Soft first, hard as the
fallback, so a tight plan gives up the LABELS rather than giving up on tracking. When nothing fits
anywhere — the panel is 420×~320 and plenty of plans are smaller — it takes the side with the most room
and pins the panel flush to THAT edge, the free axis still tracking the selection, instead of retreating
to an end of the plan.

It works from the UNION BOX of the markers, never their centroid: the centroid of two lights in opposite
corners is an empty patch of floor, and a panel placed politely next to that sits on top of both. Every
coordinate goes through `_toScreenPct` on BOTH axes (the old flip only needed y) — the box is anchored to
the canvas, so on a quarter-turned plan a plan-bottom light is on the screen LEFT and has to be tracked
there.

**Four things stop it jittering**, which matters because `updateLights` runs it on every watched state
change. Placement cannot change the panel's own SIZE — its width and `max-height` are percentages of
`#canvas`, never of the room left in the band it was put in — so there is no measure → move → re-measure
loop to converge; do not introduce one. The side is STICKY: the incumbent only has to still fit (slack
≥ 0) while any other side has to fit with `SLOP` to spare, so a one-pixel change in the panel's height
cannot send it across the plan. And nothing is written unless the answer actually changed, so an idle
tick leaves layout clean for the `_repositionLabels` that follows it. The call moved to AFTER
`_refreshColorPresets()` in `updateLights` for the same reason placement now measures at all: a preset
appearing or leaving changes the panel's height.

The fourth is the one that is easiest to undo by accident. **The FREE axis is computed once per
selection and then HELD** (`_cfKey` / `_cfFreeY`). The escape axis -- the one that puts the box `GAP` px
clear of the selection -- is derived from the selection alone. The free axis is cosmetic centring, and
on the `right`/`left` sides it is the one number in the function that depends on the panel's own HEIGHT.
That height is NOT a stable input: `_getLiveColors` walks every entity in the card for `state === 'on'`,
so a lamp turning on anywhere adds a preset swatch, `.presets-row` is `flex-wrap: wrap`, and the box
grows a row. Fed straight into `my - ph / 2` that slid the panel 16px on a state change the user cannot
connect to it, and back when the lamp turned off, forever, animating each one. The held value is still
RE-CLAMPED every tick, so a growing box cannot push it off the plan -- it is simply not re-centred.
`_cfKey` carries the rounded canvas size, so a real resize or a rotation does re-centre. `below`/`above`
need no equivalent: their free axis uses the panel WIDTH, which is `min(420px, 100% - 20px)` and moves
only when the canvas does. `above` legitimately moves `--cf-y` as the box grows -- it anchors by `top`,
so keeping the gap constant means the top edge climbs; the edge facing the selection does not move.

Three lifecycle details that are load-bearing and invisible. `_renderAll` RESETS all four memos next to
`_els.controlsFloating`, because a fresh element carries no `auto-placed` class and may be a different
size -- the editor re-renders on every keystroke, and `_cfSide`/`_cfFreeY` would otherwise carry a
decision made for the previous geometry into the first placement on this one. The grip's `pointerdown`
adds `.dragging` and cancels a slide still running (`_cfSlide`) BEFORE it reads the rects: the slide is
a transform animation over a left/top that is already at the target, so grabbing the panel mid-slide
measures where it is going rather than where it happens to be this frame. (The class alone stopped it
while it was a transition; no rule reaches a script animation, so the handler cancels it.)
And `_refreshColorPresets`' `requestAnimationFrame` re-places after `_updateSeparatorVisibility`, which
can un-hide the power separator, re-wrap the presets row and change the panel's height a frame AFTER
placement measured it.

`.harness/cf-jitter.test.js` locks the stability half against the SHIPPED method body -- it extracts
`_placeFloatingControls` out of the file rather than re-implementing it, and it fails on the pre-hold
code with the panel taking three distinct positions and 16 style writes across eight ticks.

**The panel is an obstacle for the LABELS too.** `_repositionLabels` scores label directions
against other markers, already-placed labels and canvas clipping, but knew nothing about the
panel -- which barely mattered while it parked at an end of the plan and matters a lot now that
it sits beside the selection. Its rect goes into `placedRects` before the greedy loop, so a
direction landing under the panel pays the same 50 as one landing under another label: enough to
prefer a clear side, not enough to beat the 1000-point "belongs to the wrong light" constraint.
The two halves meet in the middle -- placement clears the label BAND via `soft`, because a
label's WIDTH is its own `offsetWidth` and that is only known HERE, after placement has run.
Reading the rect here is safe and free: `updateLights` calls `_placeFloatingControls` before
`_repositionLabels`, and this method already flushes layout for `offsetWidth`.
`_repositionLabels` returns before measuring anything, the canvas included, when no selected or
hovered marker has a `.light-label`. That is the condition its old `visibleLabels.length === 0`
return tested, but the old return came after a canvas `getBoundingClientRect` and a walk of every
marker. That cost ~1.2 ms per update at 6x, and on every tap it was the forced layout that paid for
placement's `--cf-x` write. `window.innerWidth` is read once per call, not once per marker.

**A dragged panel stops tracking, permanently, and that reads as a bug.** `_saveFloatingPos`
writes to `localStorage` keyed per card, so a position survives reloads, and
`_placeFloatingControls` short-circuits on it in its first line. Measured: auto-placement tracks
[10,143] -> [470,99] across selections; after one hand-drop the panel sits at [36,242] and stays
there through every reselection. Double-clicking the grip (or Escape on it, since it is
focusable) clears the stored position and tracking resumes -- verified. The grip's tooltip says
so; it used to say "double-click to reset", which described returning to the bottom anchor and
stopped being true when tracking landed.

**And then the authority was scoped, because "permanently" was the wrong lifetime.** A drag is a
nudge WITHIN a group -- *not there, here* about the lights currently in hand -- not a decision about
every group you will ever select. Held past the end of that group it answers a question nobody is
asking any more: pick a different room and the panel sits beside the lights you just finished with.
The two ways back (double-tap the grip, Escape on it) are both gestures nobody finds without being
told, which makes the recovery path worse than the problem.

So a stored position now carries the GROUP it was dropped for. `_saveFloatingPos` stamps it with
`_cfSelectionKey()` -- the sorted selection, or `default_entity` standing in for an empty one --
and `_dropStaleFloatingPos`, called from the top of `_placeFloatingControls`, retires it the moment a
DIFFERENT group is selected. `updateLights` is the single funnel: every selection mutation in the
file ends there, so no drop site needs its own hook. Measured on a 640x400 plan: dropped for
`light.kitchen` at [220,52] with `dragged`; selecting `light.garage` moves it to [49,127] with
`auto-placed`, 47px clear of the new selection, and `localStorage` empty.

Three things deliberately do NOT count as a different group, all measured:

- **A state tick.** Same key, so the drop holds through `updateLights` and through an unrelated
  brightness change ([220,58] across four ticks).
- **A deselect.** Clicking the floor is not choosing a different group, and under
  `always_show_controls` the panel is still on screen -- retiring there would make a deselect look
  like it moved something. The key for an empty selection is `''`, and `_dropStaleFloatingPos`
  returns early on a falsy key. Reselecting the same group then still finds its position
  ([220,52] through deselect -> reselect), and selecting another one still retires it.
- **A resize or rotation.** The stamp is deliberately geometry-free, unlike `_cfKey` a few lines
  below it, which includes the canvas box because the free-axis offset depends on it. A hand-placed
  position is stored as FRACTIONS precisely so it can ride a resize out: 640 -> 900px kept
  `fx: 0.344` and the `dragged` class.

Two ordering details the retire depends on. The `.dragging` guard is HOISTED above the hand-placed
branch, or a state tick landing between grab and drop would throw away the position the finger is
still placing -- the drop that stamps it has not happened yet. Verified: the selection changed
under the finger mid-drag, the box kept following it, and the drop landed stamped `light.garage`.
And the retire removes BOTH classes: `dragged` and `auto-placed` share the `left`/`top` rules, so a
`dragged` left behind after `_clearAutoPlacement` has removed `--cf-x`/`--cf-y` reads as
`left: 50%` with `transform: none` and throws the box half its own width to the right.

Automatic placement is untouched by all of this -- the retire is the only new code on that path and
it returns on its first line when nothing is stored. Verified byte-identical: all 11 sweep positions
(every corner, edge, spread and the idle anchor) match v1.42.2 exactly.

**And a drag has to BE a drag.** The grip's `pointermove` had no movement threshold, so the first
pointermove of any size wrote a hand-placed position -- one pixel was enough. On touch that is not a
rare accident: a finger press almost always emits a pointermove, so brushing the grip pinned the panel
for good, in localStorage, across reloads, with no visible cause and nothing on screen to undo.
Measured: a 1px twitch moved the box 171 -> 172, wrote `{"fx":0.269,"fy":0.025}`, added `dragged`, and
the panel never tracked again. `SLOP` is 5px, matching the marquee's own "materialize after 5px" --
the same idea, that a gesture becomes real only once the hand has committed. Once crossed it stays
crossed, so a drag that wanders back within 5px keeps following the finger. A press with NO
pointermove at all never stored anything, before or after.

**The memos must not outlive the selection they describe.** `_clearAutoPlacement` reset only `_cfAt`,
and the idle early-return in `_placeFloatingControls` happens BEFORE the `_cfKey` comparison, so a
deselect left `_cfSide`/`_cfKey`/`_cfFreeY` intact. That matters because `_cfFreeY` is deliberately
HELD for the life of a selection while the panel's height is not a stable input -- a lamp turning on
anywhere adds a preset swatch and grows the box. So: select a light, deselect, let the box grow,
reselect the SAME light, and the held offset placed the panel half the height change off centre --
measured 31px on a 1400x700 plan -- permanently, because `_cfKey` was unchanged and never invalidated
it. Reselecting could not fix it; only selecting a different light could. All four memos are now
cleared on both reset paths and on the idle path, which is what `_renderAll` had always done.

**A deselect fades the panel out WHERE IT IS.** `updateLights` drops `.visible` and then places, and
the idle path used to call `_clearAutoPlacement` right there -- so `auto-placed` and `--cf-x/--cf-y`
went in the same task, before the 200ms opacity fade had produced a single frame. The box was thrown
to its CSS anchor at full opacity and faded out THERE. Measured on a 900x563 plan: [10,143] ->
[240,280], 268px, at opacity 1, in the deselect's own task; the owner's headless recording showed it
on every deselect (frames 380->381, 849->850, 1238->1239). Now a panel that is HIDING (`.visible`
gone, or `.selecting`) keeps both until the fade is over: `_cfClearTimer`, set to `_cfFadeMs(el)` --
the COMPUTED opacity duration + delay, so a theme's `--transition-base` and reduced motion's 0 are
honoured, and 0 means clear at once -- plus two frames, because the transition starts at the next
style flush rather than at the call. That flush can come late: on a slow tablet the deselect task
itself can outlast the timer, and the clear then threw the box to its anchor at FULL opacity (measured
with the task kept busy 300ms). So the timer's callback asks the fade itself: while the panel is still
hiding it reads `getAnimations()` -- which flushes style, so a fade no frame has started yet starts
there and reports all of it -- and while an `opacity` transition is running it re-arms for what is
left plus the same two frames. A selection arriving cancels the re-armed wait exactly like the first
one (same `_cfClearTimer`). An engine without `getAnimations()` keeps the timer alone. So does a
hidden document (`document.hidden`): it runs no frames, so the fade stands still until the page shows
and waiting on it would re-arm the timer for as long as the tab stays hidden, and nobody can see the
box move, so it clears at once. It parks at opacity 0. `_cfAt` is deliberately kept while it
waits: it still describes what is on the element.

Cancelled by a selection arriving first (top of the marks path: the panel moves on from where it
still is, and a half-faded panel slides like any reselection), by `_clearAutoPlacement` (a clear now
supersedes a clear waiting for the fade) and by `_renderAll`. The callback clears only an element
that is still `_els.controlsFloating` AND still `auto-placed`: the grip can keep focus through a
deselect, an arrow key on it during the fade swaps in `dragged` with its own `--cf-x/--cf-y`, and
stripping those is the `left: 50%` trap above (a `cf-jitter` case fails without the check). A panel
that stays up (`always_show_controls`, a `default_entity` with
no position) has no fade to wait for and is handed back at once -- HEAD and the fix give identical
traces there.

**The slide is a script animation on `transform` (FLIP), not animated left/top** (since v1.57.0).
At a placement the write block cancels any slide still running (`_cfSlide`), writes `--cf-x`/`--cf-y`
(left/top jump straight to the answer) and then, when the box moved and can be seen (computed
opacity >= 0.05), is not `.selecting` and `el.animate` exists, runs
`el.animate([{transform: translate(dx, dy)}, {transform: 'none'}], {duration, easing, delay, fill: 'backwards', id: 'cf-slide'})`
from where the box was. `dx`/`dy` start it exactly where the left/top transition used to: a box this
method placed from the answer it wrote last (`_cfAt`), another placed box (`dragged`) from its
computed `left`/`top`, plus the computed transform's `m41`/`m42` while a slide is still running, so a
retarget carries on from where it is; a box with neither class -- at its CSS anchor, after a retire,
or a fresh element after `_renderAll` -- from `left: 50%` on x and in place on y. In the panel's own
px, never from its rect, which is in SCREEN px and a different length on a dashboard that scales the
card (measured at 0.75, a rect-based delta started the slide 82-106px off). `.auto-placed` itself now
transitions `opacity` only.

The timing is read, before the first write, from the panel's computed `animation-duration` /
`-timing-function` / `-delay`, which `.controls-floating { animation: none var(--transition-fast) }`
gives it through the same cascade a CSS animation would have: `--transition-fast`, anything
overriding it, and reduced motion's `animation-duration: 0.01ms !important`. A `custom_css` that gives
the panel animations of its own turns each longhand into a comma-separated LIST, which `el.animate`
rejects; the slide takes the FIRST item of each (split at top-level commas, so `cubic-bezier(...)` and
`steps(n, ...)` stay whole), with that item's own unit. An easing the engine still rejects means no
slide: the box just moves. `onfinish` drops `_cfSlide`.

The slide fills `backwards`. A positive delay, which only a `custom_css` can give the panel, holds
the box at the slide's START through the delay, as the left/top transition's delay held it. With no
fill the box would sit at its target for the delay and then be thrown back to start the slide
(Chrome 158, delays of 120 and 300 ms). With no delay there is no before phase, so the fill changes
nothing, and it never fills forwards, so a finished slide holds no transform.

**Every path that used to stop the transition cancels the animation**, because no rule reaches a
script animation: `_renderAll`, `disconnectedCallback`, a band starting (`_syncSelectingClass`), the
grip's pointerdown (right after `.dragging` goes on) and keyboard nudge, the hand-placed swap in
`_applyFloatingPos`, and `_clearAutoPlacement`. A cancelled one never runs again, and nothing else
restarts it. That is the reason it is a SCRIPT animation: a CSS animation starts again from its first
frame whenever its rule starts to apply again, so a detach (a view switch, a conditional card, a
masonry move) or a `display: none` on the card or an ancestor mid-slide replayed the whole slide (460px
in the harness) when the card came back.
`.harness/cf-slide.test.js` pins the slide (one `el.animate` per visible move, the timing read from
the computed longhands including a `custom_css` list, no replay after a detach or `display: none`,
every cancel site, and the `backwards` fill: E1 the fill itself, E2 a 50 ms `custom_css` delay that
holds the box at its start, E3 no delay, timed and moving exactly as before), and
`.harness/cf-fadeclear.test.js` the deselect clear that asks the fade.

Why not left/top, and why not a transition: Chrome cannot run a left/top transition on the
compositor (a trace of a reselect lists both as `compositeFailed`), so the old slide re-ran style,
layout and paint on the main thread in every frame, right after the tap that caused it -- 5-9 layouts
and 10-20 paints per sliding reselect at 1x, against 2 and 5 with a transform. A transform TRANSITION
starts only from a value an earlier style pass has seen, so it needs a forced style + layout per
placement to commit the translate; an animation needs none. The reads before the writes are of style
the placement's rects have just brought up to date (the opacity; the transform only while `_cfSlide`
runs; left/top only for a box this method did not place; the timing only when there is a slide to
start), so a placement still forces exactly one style + layout, as before (10 of 10 placements on two
layouts), and a trace shows the slide running with no `compositeFailed`.

What it does differently, both declared:

- A retarget heading back toward where the previous slide started used to finish that axis early
  (CSS shortens a reversing transition, per property); every slide now takes the full
  `--transition-fast`.
- A detach or `display: none` mid-slide never replays it, but the animation keeps time on the
  document timeline. Hidden for longer than the slide, the panel comes back at its target; hidden
  for less (20-60ms, or a same-task toggle with a forced style pass), it shows the rest of the
  original slide at its time-correct position, where the transition jumped to the target.

**A panel nobody can see has nowhere to slide FROM.** Fading in from fully hidden, the slide started
wherever the box had been parked -- from `left: 50%` on x and in place on y, because `top: auto` cannot
interpolate -- and the first visible frames were mid-slide: 19-20px off target on the harness plan,
~46-50px in the recording. The write block reads the computed opacity before any write and, below
0.05, starts no slide: the box takes its new left/top and fades in where it is going. Gated on what is
ON SCREEN, not on how the box got there, so it also covers the two other ways in: a band ending (the
panel was placed while `.selecting`) and the hand-placed retire -- `_placeFloatingControls` measures
between the retire and the write, so a `dragged` panel that faded out with its group used to slide in
from the anchor too. A panel that is still visible, even half-faded, slides as before. `.selecting`
never slides, whatever its opacity.

Measure it with `.harness/cf-fade.html` (`?src=_baseline-head.js` loads a HEAD copy written by
`git show HEAD:hass-spatial-lights-card.js > .harness/_baseline-head.js`; `compare(name)` runs a probe
against both in iframes). It shims rAF and DRIVES the panel's CSSTransitions -- `currentTime` set from
real elapsed time since each was first seen -- because a hidden pane never advances the document
timeline, so the rect lies and a fade never finishes. `scenario`: deselect holds the rect through the
whole fade and parks at ~268ms at opacity 0 (HEAD: 268px jump at opacity 1); reselect after the fade
lands 0px off target with only `opacity` animating (HEAD: 19px, `left` sliding); reselect 90ms into
the fade (opacity 0.31) cancels the clear and slides on from the old spot. `lassoStart` and
`retireHidden` cover the other two entries. Placement targets for nine selections are identical to
HEAD. The same driver -- a `setInterval` seeking `shadowRoot.getAnimations()` of EVERY
`spatial-light-color-card` in the document, since some probes build their own cards -- is what makes
`lasso.html#panelStepsAsideBoth` / `#panelNeverStuck` and `controls-place.html#previewLeak` meaningful
in a hidden pane: without it they read a frozen fade or slide and fail on HEAD and the fix alike. Run
`controls-place.html` probes in ONE tab at a time: `mount()` clears `localStorage`, which is shared
per origin, so two tabs running at once flip each other's stored-position assertions. `cf-jitter.test.js` extracts
the shipped `_clearAutoPlacement` as well now and has five deselect cases; two fail on HEAD (the hold
itself), and the hand-placement one fails without the `auto-placed` check in the callback.

**`cf-fade.html` names the script slide.** `snap()` listed the panel's animations as
`transitionProperty || animationName`, and the slide (`id: 'cf-slide'`) has neither, so it listed as
an empty name and `retireHidden`'s `/left|top/` test passed whether or not the panel slid. Since
v1.57.0 a script animation lists as `'#' + id` (`#cf-slide`) and `retireHidden` tests
`/left|top|cf-slide/`. The driver seeks script animations like any other, so the traced positions
stay meaningful.

**The editor preview used to write into the dashboard card's slot.** `_floatingPosKey` hashes the
entity list and title, and the preview is built from the SAME config, so both hashed to one key.
Nudging the panel aside in the preview -- while the config sidebar covers half the plan, which is
exactly when you want to -- pinned the real card on its next load. Verified: a freshly created card
with `_isInsideEditorPreview()` false came up carrying `dragged` and never tracked. The preview now
scopes its key with a `preview|` prefix rather than being refused storage, so a position dropped there
still survives HA rebuilding the preview on the next keystroke. `_loadFloatingPos` memoizes per KEY
rather than once for the life of the card, because the key depends on a DOM-ancestor question that has
no answer until the card is connected and `_renderAll` legitimately runs detached -- caching the first
answer would let a preview card keep a dashboard position it read while it was still homeless.

**The panel's width is a question about the CARD, never about the viewport.** `.controls-floating`
was forced to `calc(100% - 24px)` inside `@media (max-width: 768px)`, and on a tablet those two
disagree: a 768px viewport matches the query while the card is still 740px wide. The panel came out
716px on a 740px canvas, so `maxX` was 24 and, after the `EDGE` clamp, there were exactly **4px** of
horizontal travel. Selecting a group on one side of the plan and then the other moved the panel four
pixels -- it read as "the controls stopped relocating", with nothing on the card to explain it. The
base rule already says the right thing at every width (`min(420px, calc(100% - 20px))` is
full-width-minus-a-margin on a narrow card and 420px wherever there is room), so the override was
worth 4px on the phones it was written for; the four properties beside it were byte-for-byte the base
rule's. Measured on the same 740x463 tablet canvas: horizontal range 10..310 instead of 10..14, four
sides used, gap 47px, never covering the selection. The panel's width no longer depends on the
viewport at all, which is a stronger guarantee than any single measurement.

**The way back has to exist on the device you are holding.** The grip's own `pointerdown` calls
`preventDefault()` for every pointer type, and for a TOUCH pointer that suppresses the compatibility
mouse events the browser would otherwise synthesise -- `click`, and with it `dblclick`. So the
double-click reset never fired on a touchscreen, and the only alternative, Escape on the focused grip,
needs a keyboard a tablet does not have. A panel pinned on a tablet could not be unpinned at all: the
single documented recovery path and its fallback were both shut. The reset is now also counted in
POINTER events -- two taps on the grip inside 350ms, the card's own double-tap window -- so it works
the same whether or not the browser synthesises anything. A tap is a pointerup with no `st.last`,
i.e. one the drag threshold never promoted, and `pointercancel` is excluded so an interrupted gesture
cannot count as half a double-tap. The handler is idempotent, so a mouse firing both the tap pair and
a real `dblclick` costs nothing.

**A drag that never gets a pointerup froze placement outright, and that is worse than a pin.**
`.dragging` makes BOTH `_placeFloatingControls` and `_applyFloatingPos` bail, and the `st` closure
makes every later grip event belong to a gesture whose finger is gone. `_cancelActiveInteractions` --
the single sink for "abort everything", reached from `pointercancel`, `visibilitychange`,
`window.blur` and the top of `_renderAll` -- knew about `.light` and `.canvas-element` drags but not
this one. Not exotic on a tablet: start dragging the panel, then switch apps or let the screen lock.
Measured: the panel sat at [201,30] through three different selections with NOTHING in localStorage,
so the double-tap could not help either -- there was no stored position to clear, and only a full
`_renderAll` healed it. The drag now has one ender, `finish()`, exposed as `_endGripDrag` for the sink,
with a class sweep beside it as belt-and-braces because the closure belongs to whichever element
`_bindFloatingDrag` last bound.

The abort COMMITS the drop rather than discarding it, matching what the sink already does for a
pending slider value ("commit any pending slider value so end-of-gesture survives DOM rebuild") --
and it must, because `_renderAll` calls it on every config change. So the panel ends up pinned exactly
as if the finger had lifted: an ORDINARY hand-placed panel, which the double-tap can undo.

**A drag is not half of a double-tap.** `_gripTapAt` is cleared whenever a drag commits and on
`pointercancel`, or tap-then-drag inside 350ms left a live timestamp and the NEXT tap read as the
second of a pair -- resuming tracking and discarding the position just dropped.

**The grip is 44x5 px to look at and 60x27 to hit.** A 5px-tall bar is the right LOOK for a grab
handle and the wrong target for a fingertip nearer 40px across -- and this one carries the drag plus,
since the double-tap landed on it, the only way back from a hand-placed position. A `::before` with
negative insets takes the hit area past the 24x24 minimum without changing a pixel of the appearance.
It cannot swallow anything underneath: the grip is the panel's first child and the padding it grows
into is the panel's own.

**Moving the lights is as much a reason to re-place as selecting them.** `_smoothApplyPositions` is
the funnel the card's own position mutations go through -- arrow-key nudge, undo, redo -- and it
ended with the comment "Controls may rely on selection state; keep as-is." That was true when the
panel parked at a fixed end of the plan and only cared about WHICH lights were selected; once it
started tracking their geometry, a position change became exactly as relevant as a selection change.
The markers animated to their new places over 200ms and the panel stayed behind until some unrelated
state change happened to run `updateLights`.

`.harness/controls-place.html` drives the rest: `sweep()` walks a selection round every corner and edge and
reports overlap, gap and whether the box stayed inside the canvas; `stability()` asserts it does not move
across five ticks and an unrelated state change; `handPlaced()` asserts a dropped position survives a
reselection. `tapVsDrag()` asserts a 2px twitch on the grip moves nothing, stores nothing and keeps
tracking while a 72x48px drag moves, stores and pins; `memoAcrossDeselect()` asserts the memos are
null while idle and that reselecting after the box grew re-centres to within 2px;
`previewLeak()` asserts a preview drag and a dashboard card resolve to different keys and that the
dashboard card still tracks; `positionMove()` asserts the panel follows a selected light that moves
under it. `travel()` asserts the panel has real horizontal range on a tablet-sized card (run the pane
at 768x1024); `touchReset()` asserts two POINTER taps clear a pinned position and resume tracking with
no `dblclick` dispatched anywhere, and `slowTaps()` asserts two taps 600ms apart do not. `abortMidDrag()` asserts an interrupted drag leaves
no latch, commits like a normal drop and is still clearable by double-tap; `dragThenTap()` asserts a
trailing tap does not discard the drag before it; `gripHitArea()` asserts the hit box clears 24x24
while the visible bar stays 44x5.

**The model is HSV with V pinned to 100.** HSL cannot express the tint axis -- dropping HSL saturation
goes to grey, not white -- so `hsvToRgb`/`rgbToHsv` are the maths, even though the CSS gradients use
`hsl()` for the fully saturated end, where the two models agree.

**`tint` is 0 at the vivid end and 100 at white**, which is the direction the gradient reads left to
right, so the plain `<input type="range">` plumbing needs no reversing and saturation is simply
`100 - tint`. The bars are ordinary range inputs bound with `_bindSliderGesture`, so they inherit pointer
capture, the vertical-scroll heuristic and the commit-on-release that the brightness and temperature
sliders already use. That is most of why the wheel's magnifier and long-press overlay are gone: a
full-width bar needs no aiming aid, and `_openLargeColorWheel`, `_drawLargeColorWheel`, `_updateMagnifier`
and friends went with it.

`_colorBarsRGB()` reads the two values; `_syncColorBars()` pushes state back into appearance (the
brightness track that serves as the preview, and the tint track's gradient, which starts at the
currently chosen hue). `_updateControlValues`
syncs the bars FROM the lights unless `_activeSliderGesture === 'color'` -- a live apply round-trips
through hass and returns as state, so writing it back mid-drag would make the thumb stutter against the
finger. The preview (the brightness track) shows the light's ACTUAL colour rather than the bars'
reconstruction, because a dim or warm-white light has a value the bars cannot express with V pinned
to 100.

**Picking a hue snaps saturation to full.** `_forceFullSaturationFromHue()` runs on the two paths a
hue change can arrive by -- `_bindSliderGesture`'s move handler and the shared keyboard `input`
listener -- and always BEFORE `_syncColorBars`/`_colorBarsRGB`, which read `tintSlider.value` back out
of the DOM: a late reset ships one pastel frame and seeds `_lastLiveWheelRgb` with it. On EVERY hue
change, not just at gesture start, because the keyboard path never reaches `_bindSliderGesture`.

It is deliberately NOT in `_syncColorBars` or `_updateControlValues`. Those also run when state
arrives FROM the lights, where snapping would make a genuinely pastel bulb misreport itself as fully
saturated and would overwrite the saturation the user had just chosen, one round trip later.

The scroll-abort has to put it back. `_bindSliderGesture` reverts `el.value` on a vertical swipe, and
without `startTint` the swipe would still have destroyed the saturation on its way past -- the gesture
changed nothing the user can see yet snapped the bar below. `updateVisuals(revert)` suppresses the
snap on that path.

**There are TWO floors, and conflating them was a mistake worth recording.**

`BRIGHTNESS_MIN = 1` is the BAR's floor: the bottom of the scale HA accepts for a light that is on,
so the bar reaches as dim as the hardware will go and stops exactly one step short of the zero that
would switch it off -- which is the power toggle's job. The fill is measured against `MIN..255` rather
than `0..255`, or it disagrees with where the native thumb lands. `BRIGHTNESS_MIN_PCT` is
`max(1, round(MIN/255*100))` and every percentage readout floors at it: 1/255 rounds to 0, and a bar
that cannot switch a light off must not announce "0%" at the one position it can reach.

`PREVIEW_MIN_RATIO = 0.25` is the SWATCH's floor, and it constrains nothing else. The track doubles as
the colour preview and dims linearly, so a genuinely dim light rendered it unreadable: at the bar's
floor a warm white computes to rgb(1,1,1), the right hue in principle and indistinguishable from off. `dimPreviewRGB` clamps
the ratio it paints with, so every real brightness from 1% to 25% shows the same 25% swatch
(rgb(62,51,40), luminance 53 against 2) and above that the swatch tracks the value exactly.

The two were briefly the same number -- the bar's floor was raised to 64 to fix the swatch -- and that
forced a choice between a readable swatch and a usable dimming range. They are independent because
they answer different questions: how dim may the LIGHT go, and how dark may the SWATCH go. Neither
touches the value, the fill or the service call: at the bar's minimum the card still sends
`brightness: 1` and still reports "1%".
Clamped at three sites, but `_handleBrightnessChange` is the one that matters: it is the only seam
that emits a `brightness:` value, and `_pendingBrightness` can have been captured before a re-render.
`_brightnessRatio` is untouched -- a light REPORTING 0 still renders dark; only the bar lost the
ability to command one.

**The brightness track is the colour AT that brightness.** `dimPreviewRGB` multiplies per channel,
linearly, because the request is literally "1% of colour": at the floor a warm white computes to
rgb(1,1,1), which is what the swatch floor then clamps. A gamma curve would put 1% at roughly 13%
grey, which is not almost-black.

Two things make it correct rather than merely dim. `--bar-preview` holds the ALREADY-DIMMED value, so
a brightness-only repaint must not read it back and dim again -- that compounds and the track walks to
black as you drag. `_barBaseRGB` remembers the true colour and every repaint starts from it. And the
dim never leaves the preview: `_colorBarsRGB()` keeps V pinned at 100 and is what `rgb_color` is built
from, because brightness is its own axis on the light -- folding it in would dim twice on an rgb bulb
and then walk toward black as each dimmed value round-tripped through hass. Verified: with the bar at
5%, a hue move still sends `rgb_color: [0,255,0]`.

**A light with NO colour previews as WHITE, never as the last colour seen.** `avgState.color` is
null for a plain dimmable bulb -- Home Assistant reports no `rgb_color` because there is not one --
and three separate places guessed at a colour instead of saying so. Two of them guessed the picker's
default hue (`[255,165,0]`, in `_colorBarsHTML` and in `_paintBrightnessPreview`'s unseeded
fallback), which put an ORANGE bar under a white bulb on first paint. The third was worse and is what
was reported: `_syncColorBars` paints the track from `_colorBarsRGB()`, i.e. from the hue and
saturation bars' own positions -- and those are only written when the selection HAS a colour, so they
still hold the last coloured selection's. Select a blue RGB light, then a plain dimmable one, and the
dimmable one's track was painted blue. Measured at `rgb(0,0,115)` on a white bulb at 45%; `rgb(115,75,0)`
for the orange half on a fresh card.

The base is now decided in ONE place in `_updateControlValues` -- `rgb || WHITE_RGB` -- and passed
into `_syncColorBars(base)` rather than left for it to read back, so no wrong value is written and
corrected a few lines later. The drag paths still call `_syncColorBars()` with no argument, where the
bars ARE the truth. Measured after: blue selection `rgb(0,0,200)`, then white `rgb(115,115,115)`, then
blue again `rgb(0,0,200)`; a hue drag still repaints the track live.

`WHITE_RGB` is not a placeholder. Dimmed by the bar it is the grey of a white bulb at that level,
which is exactly what the track is for. Colour-temperature lights do not reach it: HA derives
`rgb_color` from the kelvin, so a warm white arrives as a real colour (measured `rgb(180,127,76)`)
and takes the normal path. A `color_temp` light whose integration omits `rgb_color` goes white.
The card does not synthesise a colour from its kelvin, although it could: `_kelvinToRgb` (Tanner
Helland, §2) exists, but only the live temperature presets' swatches use it, and the temperature
bar's ramp is a static CSS gradient, a visual affordance rather than a readout. White is the honest
answer for a light that reports no colour, and since v1.60.0 it is the same answer everywhere: the
marker, its halo, the light field and the wall editor's dot all fall back to `_colorlessColor` (§3),
so a plain dimmable bulb is white on the plan as well as on the bar. Until then the bar said white
while the plan painted the same bulb orange.

**A dimmed track is a black track, so the hairline had to adapt.** The inset was a fixed
`rgba(0,0,0,0.18)` -- black on black once the colour is dimmed, measured 1.15:1 against the slot at
the floor, i.e. the control becomes a hole in the panel. `dimPreviewEdge` flips the ring to a light
one below a quarter luminance. `:disabled` also gained `filter: grayscale(1)`, because a 40%-opacity
coloured track and a near-black live one read the same at a glance; losing the colour is what says
unavailable.

**Two traps, both hit while building this.** Vendor track pseudo-elements need their OWN rules: a browser
that does not recognise one selector in a comma list throws away the WHOLE rule, so pairing
`::-webkit-slider-runnable-track` with `::-moz-range-track` left both engines with no track at all and the
bars rendered blank. And the release commit must not repeat what the trailing live apply already sent --
`_lastLiveWheelRgb` records what actually went out and the commit skips an exact repeat, cleared at
pointerdown so it can never suppress a fresh gesture that merely lands on the same colour.

**And the ABORT has to do both of those things too, which it did not.** A cross-axis swipe sets
`isScrolling`, so `endInteraction` skips the commit block entirely -- including the
`_cancelLiveWheelThrottle()` that makes the commit authoritative. The queued trailing apply therefore
survived the abort and reached the lights ~150ms after the finger was gone: `crossAxis('hueSlider')`
reported `{reverted: true, sentNothing: false}`, a bar that snapped back over lights that had not.
Reverting `el.value` and `startTint` was only ever half of an abort; the other half is the call already
in flight. The branch now cancels the throttle BEFORE `updateVisuals(true)` and nulls
`_lastLiveWheelRgb` after it (the restore sets it), both gated on the colour bars so an abort on
brightness cannot disarm a hue gesture running under the other finger.

The abort still sends exactly one call, and should: `updateVisuals(true)` re-opens the throttle's
leading edge with the pre-gesture colour, undoing the tap-to-set that `pointerdown` had already pushed
to the lights. That restore goes out with the finger still down. `window.abortSendsNothing()` in
`.harness/vbar.html` measures from the release, which is the only moment at which a call is evidence of
a bug, and covers all four bars -- brightness and temperature pass by construction, and are in the list
so that a future live-apply on either cannot regress silently.

`_applyColorWheelSelection` / `_applyColorWheelSelectionLive` / `_cancelLiveWheelThrottle` survive
unchanged: they are the shared service-call seam, used by the presets and keyboard paths too, and the
leading+trailing throttle is what keeps a drag to ~7 calls/sec.

## 8. Glow / Walls

**One renderer: the light field** (since v1.58.0). Every projected light is drawn on one shared
`<canvas class="light-field">` by `_renderLightField`. Which lights it draws is `_lightProjects`, and
whether the card has a field at all is `_fieldActive` (both below, "Which lights project").

Until v1.57.0 there was a second renderer, upstream's: a `.light-glow` div inside each marker, painted
with a CSS gradient, a `filter: blur` and a PNG wall-shadow mask per light (`_updateGlow`,
`_updateAllGlows`, `_applyWallShadows`, `_generateWallShadowMask` and friends). It drew every card
that set `glow.enabled` without `light_field.enabled: true`, and it was the fallback when the field
failed. It was removed rather than fixed, for two measured reasons:

- **It was wrong on turned plans.** The wall mask counter-rotated the walls by `gc.direction`,
  assuming the element was rotated by it. The `round` element never is, and `_getGlowConfig` adds
  `plan_rotation` to every light's direction, so from v1.20.0 every round light on a turned plan had
  its mask swung 90, 180 or 270 degrees about the light: a room-shaped cut-out lying across the next
  room. On a ~60-light plan turned 270 (520 px wide), 64.0% of the pixels that should have been lit
  came out dark and 12.8% of the pixels in shadow came out lit, judged by a straight-ray test from
  each light against the walls. A fix for that and four smaller mask defects brought both to 0 (at most 10 shadow pixels lit
  in any case tried), but:
- **It was heavier than the field**, measured on that fixed build (6 fresh pages per setup, Williams
  order, paired ratios against an A/A floor). With an accelerated canvas at 1x, a tap cost 13x the
  GPU-process time (1905 vs 139 ms) and 2.8x the main thread, a one-light update 2.5x the main
  thread and 3.0x the GPU, and a lasso move's 95th-percentile latency was 5.0x. On the slow-tablet
  emulation (software canvas, CPU throttled 6x) it kept each main-thread task shorter -- longest
  task 0.30-0.45x, tap p95 0.71x, because the field's draw is one ~171 ms task there -- but moved the
  cost onto the raster threads: 36x (one-light update) to 103x (tap) the raster work, and 3.1-5.7x
  the main-thread plus raster CPU. Every hass update rewrote all ~60 glow styles (~64 ms at 6x, half
  of it re-assigning data-URL masks) and re-rasterised every overlapping blurred, masked glow (~632
  ms of raster per update at desktop speed, against ~17 ms for the field). The throttle slows only
  the main thread, so that emulation understates it on a real tablet.

It also could not mix colours, its `blur` could not soften a wall shadow (CSS applies the filter
before the mask, so the mask cuts the already-blurred glow; measured, the light past a wall was the
same at blur 0, 12 and 30), and it was ~875 lines of second renderer that every emission change had
to be mirrored into.

**Sizes may be plan-relative.** `glow.width`, `glow.length` and `light_field.radius` accept a number (CSS px) or a `'NN%'` string. `_normalizeGlowLength` preserves the `%` form verbatim; `_resolveGlowLength(value, rect)` resolves it at paint time against the canvas WIDTH (not the diagonal or height, so a round pool stays round whatever the plan's aspect). `_normalizeGlowOverrides` must route `length`/`width` through `_normalizeGlowLength` too, not `Number()`: `Number('26%')` is NaN, so per-entity percentages were silently dropped and the light fell back to the card-level size. It passes a null fallback, so an unusable value omits the key rather than inventing a default.

The field resolves them in `_getFieldEmitter`, against the rect it is drawing. Pixels are inherently width-dependent (56% of the plan at 460px, 19% at 1360px), which is why the editor preview and the dashboard disagreed; percentages are width-invariant. Plain numbers stay px for back-compat; only `light_field.radius` defaults to `'19%'`, being new to this fork.

**`glow` and `light_field` are not two features.** `glow.*` says WHAT each light emits — shape, width, length, direction, spread, start_width, intensity, falloff, gradient_stops, offsets, colour, custom_shape, scale_with_brightness — and the field reads ALL of those (once `params_set`, below); `light_field.*` says HOW that emission is composited (blend, exposure, ambient, soft-shadow samples, quality) and, through `enabled`, whether lights nobody configured project at all. `glow.blur` and `glow.edge_softness` do nothing: only the per-element renderer ever read them, and since v1.58.0 they are kept in the normalizers (`_normalizeGlowConfig`, `_normalizeGlowOverrides`) only so existing YAML neither breaks nor warns. That is a real gap, not an equivalence. An earlier version of this line said the field "models soft edges with `samples`/`source_radius` instead", which conflates two different edges: those jitter the emitter ORIGIN to widen SHADOW penumbra with distance from an occluder, and with no walls in range they do nothing at all to the glow's own boundary. The field implements every falloff, `uniform` included (`_fieldGradientStops` gives it a flat `[[0, 1], [1, 1]]`); what it lacks is a SOFT EDGE, so a `uniform` pool and a `custom` shape end hard where the old renderer could feather them. (This paragraph used to call `falloff: uniform` classic-only. Only its soft edge ever was.) Closing that would mean giving `_fillFieldPolygon` a real edge-softness term. The two inert keys still count towards `params_set`, so `glow: {enabled: true, blur: 12}` takes the px emission defaults (a 60x80 px cone) rather than the `light_field.radius` pool: excluding them would change what a `light_field.enabled: true` card with such a block draws today. `light_field.radius` (and `light_field.falloff`) apply only to lights whose card-level `glow` has no emission key, i.e. `params_set` false.

**The pool / cone cliff is real in YAML and hidden in the editor.** Authoring ANY emission key flips `params_set`, and every light jumps from the round `light_field.radius` pool to that key plus the px defaults: one `intensity: 0.5` turns a ~38%-wide disc into a 60x80 px cone. That is the card's rule and it is not changed (a `light_field.enabled: true` card with such a block draws it today). What the editor does about it, since v1.58.0, is make the first edit not cross the cliff: `_glowPoolEmission()` returns what a block with no emission key paints -- `{shape: 'round', width: 2 x light_field.radius, falloff: light_field.falloff}`, plus `direction` on a turned plan (below), asked through the card's own normalizers so "no emission key" is `params_set` exactly, and null once any emission key is authored -- and (a) `_showGlowPoolEmission`, called from `_setDOMValues` right after the glow rows are filled and again when Reach (`cfgLfRadius`) changes, shows those values in Shape / Width / Length / Falloff / Direction (and hides the custom-shape row) instead of the cone defaults the rows would otherwise display; (b) every emission writer in `_attachEditorListeners` goes through `ensureGlowEmission`, which writes `shape`, `width`, `length` (= `width`), `falloff` when it is not the glow default `smooth`, and `direction` when there is one, BEFORE the touched key. The writers are scale_with_brightness, shape, custom_shape, falloff, direction, spread, length, width, offset_x, offset_y, intensity, start_width, the colour text field (input and change) and the colour picker, plus the per-entity override writers below. The master switch does not seed: `enabled` is authorship, not emission. A round width of twice a percent radius resolves to exactly twice the radius (doubling is exact in binary), so the seeded block paints the same emitter field for field. `length` is seeded because a pool light's length is ALSO twice the radius (`_getFieldEmitter`'s `params_set: false` branch) and a disc ignores it, so it changes no pixel; without it the first Shape change to oval or a directional shape started from the 80 px default length (an oval 300 px wide and 80 px long on a 150 px reach) instead of the pool's footprint.

**Clearing a row that only shows the pool writes nothing.** `_showGlowPoolEmission` puts values into rows (Width, Length, Direction on a turned plan) that v1.57.0 left empty, which makes clearing one a real `change`. Seeding and then deleting the key would leave `{shape: 'round'}` with no width (every light the 60 px default disc) or a seeded disc with no direction (solved in the turned frame again, the defect below), and a first draft of the seed did exactly that. The number-field handler therefore returns before seeding when the value is empty and `_glowPoolEmission()` is not null, and puts the shown value back. Clearing a row of an AUTHORED block still deletes its key.

**The per-entity override writers seed too.** `_getFieldEmitter` reads an override's emission keys only through `_getGlowConfig`'s merge onto a card-level block with `params_set`, and overrides never set it, so on a pool card the per-entity Shape / Custom shape / Direction / Intensity rows wrote keys that changed nothing on screen (true of every `light_field: true` pool card in v1.57.0, and of every former per-element `glow: {enabled: true}` card from v1.58.0). Each of those writers calls `ensureGlowEmission()` before it writes a value (not when it clears one: on a pool card the key it removes was inert, and seeding there would activate the other overrides for nothing), so the card block becomes the explicit pool and the override applies. The card's rule is deliberately unchanged; the editor now meets it. The per-entity placeholders say what "Global" paints: `Global (round)` and the pool's direction while `_glowPoolEmission()` is not null, the block's own shape (default cone) and direction otherwise.

**On a turned plan the seed also writes `direction: 360 - plan_rotation`, and it has to.** The pool is never turned (`_getFieldEmitter` gives a block with no emission key direction 0), while an authored block's `direction` -- default 0 included -- is turned by `_getGlowConfig`. Seeded without a direction, the disc was the same circle solved in a frame turned by `plan_rotation`, and the shadow solve, exact as geometry (visibility is affine-invariant, below), is not bit-identical across frames, because its rays and corner epsilons are cast in the light's own frame: on a 59-wall plan, with overrides dropped, 4156-26613 of 2.6M field pixels moved at 270 and 4451-25866 at 90, by up to 255 levels, along shadow edges. `360 - plan_rotation` turns back to exactly 0, so the seeded disc is solved in the pool's own frame: 0 pixels differ and the field hashes match at 0/90/180/270 for each `light_field` tried (the default 19% reach, 12.5% with `linear`, 140 px with `exponential`, no `light_field` block), seeded and then with Intensity set to the 70% it already showed. Unturned plans get no `direction` key and the Direction field shows blank. Three consequences, all editor-only (what a card paints for a given config is unchanged):

- The seeded direction is invisible on a disc but steers a LATER shape change: pick Cone after the seed and it points down the SCREEN, not down the plan as an unseeded YAML `shape: cone` would. The Direction field shows the number, so it is not hidden.
- Seeding gives the card-level block emission keys, so from then on the emission keys in `glow_overrides` apply (overrides never set `params_set` themselves; see "What does it emit?" below), and an override `shape` with no `direction` of its own inherits the seeded one, so it too points down the screen.
- A percent `light_field.radius` above 200% seeds a width the glow normalizer caps at 400%, so that seed is smaller than the pool. Since v1.60.0 the editor's Reach takes a percent too, so this is reachable from the editor, not only from YAML.
- "Only what you touched changes" holds for lights WITHOUT per-entity emission overrides. Any seed -- a card-level row or a per-entity one -- activates every override's emission keys at once, so a light whose override names a shape or an intensity changes with the first edit, whichever row it was (setting card Intensity to the 70% it already showed turns an override `{shape: cone, intensity: 0.3}` from the pool disc into that cone). That is the override rule ("What does it emit?" below) doing what it says.
- The seeded `direction` is an authored key, so it turns with any later change of `plan_rotation`: seed at 270 (direction 90), rotate the plan back to 0, and a later directional shape points screen-left.
- After any seed, Reach (`light_field.radius`) no longer changes anything: it is read only in the `params_set: false` branch. That was already true after any emission edit in v1.57.0; the seed makes the moment invisible, because it changes no pixel. Edit Width (and Length) in the Emission block instead. Since v1.60.0 the editor says so: `_syncReachRow()` disables Reach and shows `#cfgLfRadiusNote` whenever `_glowPoolEmission()` is null, i.e. once any emission key is authored. It runs from `_setDOMValues` and at the end of `_fireConfigChanged`, because the editor does not re-render after its own edits, so the row follows the first seed and comes back when the last emission key is cleared.

`projection.test.js` pins it: E1-E6 (the pool's values, px and % reach, `params_set` exactly, seeded = pool), E1r / E1u (the turned-plan direction, none unturned), E7 (seeded = pool exactly at 90 / 180 / 270 for three reach / falloff cases), E7s (the seed writes all four keys) and E7w (every emission writer in the shipped editor seeds first; an unseeded falloff handler fails it). The rest drive the shipped `_attachEditorListeners` on a stub DOM: E10 (clearing Width, Length or a turned plan's Direction on a pool card emits nothing and puts the value back; E10d: clearing an authored key still deletes it), E11 / E11s / E11o / E11d (the seed writes `length`, still paints the pool exactly at 0 / 90 / 270, and a first Shape change to oval starts at the pool's footprint), E12 / E12s / E12c / E12a (a per-entity Intensity, Shape or Direction edit on a pool card takes effect and leaves the other light exactly the pool, on `light_field: true`, bare `glow` and a 270 plan; every per-entity emission write seeds; clearing one does not; an authored block is left alone) and E13 (the "Global" placeholders). Removing the clear guard, the length seed, one per-entity seed or the new placeholder each fails its rows; seeding on a per-entity clear fails E12c. `glow-switch.html#firstEditKeepsPool(rot)` drives the real controls on a plan with two walls and compares pixel hashes; it also checks the seeded `length` and clears every row that only shows the pool (nothing emitted, the value comes back). `glow-switch.html#overrideEditApplies` sets a light's own Intensity on a `light_field: true` pool card in the real editor: the Shape list's first entry reads "Global (round)", the card block is seeded, the field equals the same config written by hand and is dimmer than the pool, and clearing the value seeds nothing. Before this, a new card switched on and nudged once went from the pool to cones on every light, and v1.57.0 had the same trap on every `light_field: true` card.

**Reach is a text field** (since v1.60.0; `cfgLfRadius`, placeholder `19% or 190`). It was an `<input type="number">`, so a percent `light_field.radius` (the `'19%'` default included) rendered as an empty field while Width showed `38%`, and a percent could not be typed back. Its writer keeps `NN%` as a percentage (capped at 400% by `_normalizeGlowLength`, and written in the normalizer's own spelling: `.5%` is stored as `0.5%`), reads a plain number, optionally with `px`, as CSS px, deletes the key when the box is emptied, and stores nothing for anything else: a value the normalizer rejects (`0`, `-5`, `abc`) and any text around the digits (`19%abc`, `25%%`, `25.%`). It used to `parseFloat` everything that was not a clean percentage, so `19%abc` became 19 px. One decimal comma is a decimal point (`25,5%` is `25.5%`, `12,5` is 12.5 px), because the field is `inputmode="decimal"` and the decimal keypad offers a comma in comma locales, where `parseFloat` stopped at it and stored 25 px. Either way it then writes back what the card will actually use (`_normalizeLightField(...).radius`), so the box never reads blank while a pool is painted.

Because they are one feature, the editor presents ONE "Light Projection" section: a single switch ("Project light onto the plan", writing `glow.enabled`), an Emission block (`#glowSettingsGroup`, `glow.*`) and a Diffusion block (`#lfSettingsGroup`, `light_field.*`). Both blocks show exactly when projection is on (`_glowProjectsEffective`), at render in `_setDOMValues` and again in the switch's change handler, because the editor does not rebuild itself after its own change. The header reads "Light Projection — on" on the same predicate, and the switch handler rewrites it too (it used to be computed at render only, so a flip left the header and the switch disagreeing until the next render; `glow-switch.html#showWallsReachable` reads the header after flipping on and off). **Show walls (`cfgLfShowWalls`) is NOT in either block**: it sits at the end of the section, always visible, because `show_walls: always` is the one `light_field` option that still does something on a card that projects nothing (`_fieldCanvasNeeded`'s walls-only canvas). It was in the Diffusion block, which follows the switch, so on a card with the switch off -- the one card where `always` is the only reason to have a canvas -- it could not be reached. `projection.test.js` E8 / E9 pin the placement on the rendered template and `glow-switch.html#showWallsReachable` drives it (visible with the switch off, on and off again; writes `show_walls`; leaves `glow.enabled` alone). The Appearance sublabel's "Light Projection › Show walls" still names where it is (its case now matches the row label). (Two `light_field` keys live outside it, under **Appearance** -- `wall_color` and `wall_width`; see §8e for why that is placement rather than an exception.) Two peer sections with two "Enable" switches had led users to turn on Glow and never discover that diffusion is what makes wall shadows and colour mixing exact.

Until v1.58.0 the section also had a **Renderer** select (Diffused / Classic) that wrote `light_field.enabled`, the Diffusion block showed only for the field, and Blur / Edge Softness rows greyed out as "(classic only)" under it. All of that went with the per-element renderer. No editor control writes `light_field.enabled` now: a hand-written `light_field: true` is kept (`_setLightFieldKey` rescues the shorthand) and still projects every unconfigured light. The editor still READS it in two places: `_glowProjectsEffective`, where it answers when `glow.enabled` is absent (the card's own rule, `_lightProjects`), and the section's initial expanded state. Blur and Edge Softness have no rows, and nothing in the editor deletes those keys. (The old '— diffused / classic' suffix was computed at render only; the '— on' suffix is also refreshed by the switch handler.)

**The master switch is three-state, and that is what makes it work.** "Project light onto the
plan" writes `glow.enabled`, and for a long time nothing on the field's path read it: `_fieldActive`
then tested only `light_field.enabled`, so with the field on the switch's ONLY effect was picking a
branch in `_getFieldEmitter`. Turning it off therefore did not stop the light -- it swapped the user's own
emission values for the defaults, and a light with `intensity: 0.17` got 0.7 instead. Measured on the
reporter's config: peak luminance 114 with the switch OFF against 28 with it ON, a ratio of 4.07
against the predicted 0.7/0.17 = 4.12. Turning the feature ON made the plan dimmer.

The fix is TWO INDEPENDENT PREDICATES, because there are two questions and `enabled` was answering
both:

- **Does this light project?** `enabled_set` + `enabled`. An AUTHORED value decides, false or true;
  an absent `enabled` means "never configured" and defers to `light_field.enabled`, so the documented
  `light_field: true` one-liner keeps diffusing every light. Gating naively on `glow.enabled` would
  have turned the README's headline install black, because `enabled: obj.enabled === true` collapses
  absent and false one statement into the normalizer. (This bullet used to add that an unconfigured
  card is "exactly what `getStubConfig` produces". Up to v1.59.0 it emitted neither `glow` nor
  `light_field`, so a new card projected nothing: in v1.57.0 it fell to the per-element renderer
  with glow off, and in v1.58.0 and v1.59.0 `_anyLightProjects` was false and it got no field at
  all. Since v1.60.0 the stub emits `light_field: { enabled: true }`, the one-liner this bullet
  protects, so a new card diffuses every light.) Since v1.58.0 this is one helper,
  `_lightProjects`, below.
- **What does it emit?** `params_set` -- did the user author any emission parameter -- and never
  `enabled`. This is what makes the switch **emission-neutral by construction**: it can turn a light
  on or off, but it cannot change what that light emits. Verified: `glow: {enabled: true}` with no
  emission key now paints energy IDENTICAL to an unconfigured card (4992400 both ways) and 0 when
  off, so toggling moves between one value and zero rather than between two different non-zero ones.

Both flags are read from the RAW object in `_normalizeGlowConfig` and both prefer an existing flag,
so re-normalizing is idempotent instead of declaring every filled-in default user-authored.
`_normalizeGlowOverrides` writes `enabled`/`enabled_set` ONLY when the key is present -- that is now
load-bearing, since `_getGlowConfig`'s `{ ...base, ...override }` would otherwise let an
intensity-only override clear the card's switch. Overrides deliberately never set `params_set`: a
card with no `glow:` block plus a per-entity `intensity` would then take the card-level PIXEL
defaults (cone, 60x80 px) and shrink from a `light_field.radius` pool to a sliver.

**Which lights project: one rule, `_lightProjects(id, gc)`** (since v1.58.0). With
`gc = _getGlowConfig(id)` (card glow and that light's override merged), an authored `enabled` decides
(`gc.enabled_set` -> `gc.enabled === true`), and with none, `light_field.enabled === true` does. Card
`glow.enabled` and the override's `enabled` reach it through that one merge, so the override wins
over the card and the card wins over `light_field`. `_renderLightField`'s entity loop asks it per
light, after the on/off test (`state === 'on'` or a scene) and before anything is emitted.

Before v1.58.0 the same answer was split across the two renderers, and the split is why the
removal could be made exact. The field's loop skipped only an authored false, so on an
`light_field.enabled: true` card it already meant "projects unless authored off" -- which is
`_lightProjects` with `light_field.enabled` true, word for word. The per-element renderer drew a
glow div wherever the merged `gc.enabled` was true, so on every other card it meant "projects iff
authored true" -- which is `_lightProjects` with `light_field.enabled` not true. Every config
therefore keeps the same SET of projecting lights; what changes is only who draws them, and only on
the cards the per-element renderer used to draw.

**`_fieldActive` answers for the CARD: is the field the painter at all?** It is
`!_fieldFailed && _anyLightProjects() && _canvas2dOk()`. `_anyLightProjects` is true outright for
`light_field.enabled: true`; otherwise it asks `_lightProjects` of every entity in
`_config.entities` (the list the field loop walks), so the card-level answer and the per-light one
come from ONE helper and cannot disagree. With `light_field.enabled` not true it is therefore exact:
`glow.enabled: true` with every light overridden off, or an `enabled: true` override for an entity
that is not on the card, projects nothing and gets no canvas and keeps its halos. (The first cut of
v1.58.0 said yes to any authored `enabled: true` anywhere -- a second, looser spelling of the rule --
and those two configs got an empty full-size canvas, an empty field pass per update and no halos; the
review reproduced it in node.) The `light_field.enabled: true` short-circuit is deliberate and is the
only place the answer is an upper bound: such a card keeps its canvas when every light turns out dark
(`glow.enabled: false`, every light overridden off) and the loop paints nothing, which is what
v1.57.0 did, whose getter read only that flag. That is what keeps those cards identical: for any
`light_field.enabled: true` config `_fieldActive` reduces to the v1.57.0 getter
(`!_fieldFailed && _canvas2dOk()` behind `lf.enabled`) and calls `_canvas2dOk` in the same cases, and
the loop's gate reduces to the old one, and so does the halo gate. Measured on the owner's config
(`plan_rotation: 270`, a 520 px card, 800x1280 at 2x), A-B-B-A: the field's pixels hash identically
on v1.57.0 and v1.58.0, 0 of 2,599,226 differ, and both builds show no halo and no `.light-glow` on
any marker. The answer is config-only, never state: which lights are on
is the loop's question, and the markup must not depend on it. When no `enabled: true` is authored
anywhere it asks no light at all.
`.harness/projection.test.js [card.js] [baseline.js]` drives the matrix of `light_field` x card
`glow.enabled` x override states (M1-M18, the memo P1-P5, the halos H1-H14) and, given a baseline
build, checks that every `light_field.enabled: true` row gives v1.57.0's `_fieldActive`, projected
set and halos, and lists the rest: against v1.57.0 only rows without that flag move, and in each the
projected set is the same, only the painter (and with it the halos) changed. `glow-switch.html`'s
`stillWorks()` checks a glow-only card (field active, no `.light-glow`) and an unconfigured one (no
canvas, halos kept).

It is memoized (`_projectsMemo`) on the identities of `_config`, `light_field`, `glow`,
`glow_overrides` and `entities`, because the getter runs at several sites per update, once per marker
in `_renderLightsHTML`. setConfig builds all five afresh; the card's own `_addLightToPlan` /
`_removeLightFromPlan` replace `entities` with a new array; nothing on the card edits the others in
place -- the editor writes its own copy and comes back through setConfig. A new path that edits one IN
PLACE must clear `this._projectsMemo`, the same contract as `_watched` in the header.

**A card that projects nothing pays nothing.** `_anyLightProjects` false means no
`<canvas class="light-field">` at all (unless the walls need it, below), no blend tokens on
`#canvas`, and a `.light-halo` on every icon-only and minimal-ui marker. That is every card without
`light_field.enabled: true` on which no listed light projects -- a new card from `getStubConfig`
until v1.60.0, a card with no `glow.enabled: true` and no `enabled: true` override, and also `glow.enabled: true`
with every light overridden off or an `enabled: true` override only for an entity not on the card.
Before v1.58.0 such a card got no canvas either (the old getter was false) and its per-element path
drew nothing, so it renders as it did.

**The halo gate is per light** (since v1.58.0). `_renderLightsHTML` emits the `.light-halo` on an
icon-only / minimal-ui marker unless `_fieldActive && (light_field.enabled === true ||
_lightProjects(id))`: a light the field paints gets none, and on a card without
`light_field.enabled: true` every other light keeps it. The halo is
the icon modes' colour carrier, i.e. a second projected-light source, and left ungated it paints
inside `.light`'s own stacking context, above the field canvas, so a light drawn both ways showed
twice the glow and its halo escaped every wall. That is the reason a light the field paints must
not have one, and it is no reason to strip a light the field does not paint. `light_field.enabled:
true` cards are the exception, on purpose: there the gate reduces to v1.57.0's `!_fieldActive` (no
halo anywhere while the field is live, even on a light overridden off), so those cards build the
same markup. Every other card is one the per-element renderer used to draw, with a
halo on every marker; now a light that projects trades its halo for the field's pool, and a light
that does not (an override-only `{light.x: {enabled: true}}` card's other lights, or a light with
"Disable glow" under `glow.enabled: true`) keeps its halo, as it did. The first cut of v1.58.0 kept
the card-level `!_fieldActive`, and those non-projecting lights showed neither a pool nor a halo.

Painting needs nothing new: `updateLights` finds `.light-halo` per marker and sets its box-shadow
from that light's colour and state, and no halo CSS depends on the field, so a halo emitted for a
non-projecting light on a live-field card is painted like any other. A projecting light has no halo
element, so nothing paints it twice. The gate reads config only (`_fieldActive` is memoized and
`_lightProjects` is config, never state), so the markup still never depends on which lights are on.
`projection.test.js` H1-H14 pin it (both icon modes, override-only, a stale override, every light
overridden off, the `light_field.enabled: true` cases, which the baseline section also checks
against v1.57.0, no 2D canvas, the failure latch, and the gate's source); putting the card-level
gate back fails four of them.

`_fieldActive` is read at five sites, and every one means "the field is the painter": the canvas
markup (`_fieldCanvasNeeded`), the blend tokens (`_canvasInlineStyle`), the halo gate in
`_renderLightsHTML`, the wall editor's windowed field, and `_renderLightField`'s walls-only branch.
**The per-light projection gate stays in the loop (and in the halo gate), NOT in the getter**, and
that is unchanged from when it was written: folding the master switch into `_fieldActive` would strip
the blend mode from a walls-only
canvas and drop the field on a card whose lights are merely all off for now, instead of stopping the
thing that paints. Walls are unaffected -- `_drawFieldWalls` runs after the loop.

`_fieldCanvasNeeded` is `_fieldActive`, or (with a 2D canvas) wall edit mode, or
`show_walls: 'always'` with walls configured. That second half is a walls-only canvas: no light, no
blend tokens, `_renderLightField` clears it and draws the walls. Until v1.58.0 it was how a card on
the per-element renderer saw its walls; now it is how any card that projects nothing does.

**There is no fallback renderer.** With no 2D canvas, or once `_fieldFailed` latches, the card has
no projected light: markers only, with a `.light-halo` on every icon-only and minimal-ui marker,
because the halo gate gives every marker one while no field is live. A throw inside
`_renderLightField` is caught in `_requestLightFieldDraw`, which releases the kept scratch
(`_releaseFieldScratch`, so no later repaint inherits a clip or a save the throw left on it),
latches `_fieldFailed`, warns once and still calls `_renderAll` so the DOM matches: the canvas goes
unless the walls need it (`_fieldCanvasNeeded`: wall edit mode, or `show_walls: always` with walls),
and the halos come back.

**The walls outlive a failed field** (v1.60.0). The walls-only canvas keeps being drawn while
`_fieldFailed` holds: `_fieldActive` is false, so `_renderLightField` runs only its walls branch.
Both `_requestLightFieldDraw` and `_renderLightField` stop only when `_wallsFailed` is set too, and
that second latch is set only when a draw that was ALREADY walls-only throws: it warns
`walls disabled after error:` and does not re-render, because the DOM already matches a failed
field and re-rendering to retry a draw that throws is a loop. A card that projects no light at all
(`_fieldActive` false, the canvas kept only for its walls) is treated the same way from its first
throw: `wallsOnly` is `_fieldFailed || !_fieldActive`, and that branch sets BOTH latches, since the
guards test both and the field latch was never set on such a card. Taking that first throw for a
field failure warned `light field disabled` and re-rendered only to run the same throwing draw
again. `_fieldActive` reads config alone (`_anyLightProjects`, `_canvas2dOk`), so nothing but a
setConfig, which clears both latches, can make that card project. Up to v1.59.0 one latch stopped
everything, so a failed field took walls that had nothing wrong with them down with it.

**A null 2D context throws** (v1.60.0) `light field canvas has no 2D context` instead of latching
in place, so it takes the one catch above, re-render included. Latching in place skipped the
re-render and left that card with a blank field and no halos, until something else
re-rendered it. setConfig clears both latches. Until v1.57.0 the per-element renderer took over on
a failure; measured above, it was the heavier and the broken one, so markers-only is the honest
fallback rather than a lesser one. `.harness/field-failure.test.js` pins the walls (W, and V for a
card that projects nothing), the null context, the scratch release and the setConfig retry.

**The editor was lying in four places, and that is why the config was never applied.**
`#glowSettingsGroup` was a DEAD id: one reference, a hardcoded `display:flex`, nothing ever hid it.
So the whole Emission block stayed visible and editable while the switch was off and every value in
it was discarded -- the reporter had been tuning an Intensity that was never in effect, which is why
turning the switch ON "made it dimmer". It was the first moment their own config applied. The header
announced "Light Projection — diffused" whenever a renderer was set, regardless of the switch. The
switch itself rendered `!!(g.enabled)`, so an existing `light_field: true` card opened reading OFF while
visibly projecting -- and the user's first flip would then write an explicit false and go dark. And
the per-entity switch had the same lie, unchecked for both "no override" and "explicitly off", so the
first click on a light projecting by inheritance killed it. All four were then fixed to show the EFFECTIVE state.

**Only two of them actually called `_glowProjectsEffective()`, and later neither did.** The header's
"diffused / classic" suffix and the master switch each carried their own inline copy of the
three-state rule, so the file held THREE spellings of one predicate; when the per-entity switch
stopped asking the question (see below) the helper was left with no callers at all while the
duplicates lived on. Both now call it, and it is the single answer again -- the same drift this
section was written about, forming again in miniature and caught by an audit rather than by a user.
Verified across five configs that the header suffix and the switch agree in every cell. Since
v1.58.0 the suffix is just "— on", on the same call; `glow-switch.html`'s `cardLevelAgreement` still
checks the header and the switch agree, and `switchHonesty` that the switch reads the effective state.

**The per-entity one has since been inverted to "Disable glow", and that removes the last of the
ambiguity rather than papering over it.** The switch now asks one question -- is this light excluded? --
and unchecked means exactly one thing: it inherits, like every light nobody ever touched. Showing the
effective state fixed the original lie and bought another: the switch moved on its own when the
card-level master switch or the renderer changed, because it was reporting a value it did not own.
Asking about the exclusion makes the control's own state the whole truth, so nothing inherited is
displayed and nothing can drift. Verified: the switch reads the same with the card-level glow on and
off, where the old one flipped.

Unchecking DELETES `enabled` rather than writing `true` -- `_normalizeGlowOverrides` writes
`enabled`/`enabled_set` only when the key is present, so removing it is what restores inheritance,
and writing true would pin the light on THROUGH a card-level off, the opposite of what an opt-out is
for. An override left holding nothing is then dropped entirely, but a sibling key survives: verified
that unchecking a `{enabled: false, intensity: 0.3}` override leaves `{intensity: 0.3}`.

The CARD is unchanged and still honours all three states, so this removed a UI affordance and nothing
else: a hand-written `glow_overrides: {light.x: {enabled: true}}` still forces one light on through a
card-level off (measured 2496206 against 0 for the rest of the plan). The editor simply no longer has
an opinion about that case, because a checkbox cannot express three states honestly.

**But it does have to SAY so.** A forced-on light reads as unchecked here -- correctly, it is not an
exclusion -- so without a word on screen the config would have a visible effect with nothing to
explain it, and the first toggle would delete it silently. The sublabel names it when
`enabled === true`, which is what makes that deletion an informed act rather than a trap. Verified the
note appears for `true` and for neither of the other two states. The group's visibility is set by the change handler as well as by
`_setDOMValues`, because the editor does not rebuild itself after its own change.

**Absent brightness means FULL, and that is one helper on purpose.** `_brightnessRatio(attributes)`
is the single answer to "how much light is this entity putting out", used by the field (and, until
v1.58.0, by the per-element renderer too). The rule used to be written per-DOMAIN and inline at each
of those two renderers -- scenes, switches and binary sensors got
255, lights got 0 -- so a `color_mode: 'onoff'` bulb, which never reports the attribute, projected a
stub while its own marker sat fully lit. Measured: painted energy 799278 against 15411785 for the
same light at brightness 255, i.e. 1/19th, which is what "no projection of light" looked like. It was
never literally zero because `Math.max(ratio, 0.05)` and `Math.max(ratio, 0.1)` floor it. The rule is
about the ATTRIBUTE being missing, not the domain, and the duplication IS how it went wrong: the
fallback was extended for scenes at one site, copied to the other, and never extended to lights at
either.

**A REPORTED 0 stays dark**, which is why this is `Number.isFinite`, not `||`. The brightness bar runs
0..255 and `_handleBrightnessChange` sends that 0 verbatim, so a light can sit at a user-commanded 0 --
and the same card already renders it as "0%" on the bar and in the aria label. `||` cannot tell 0 from
absent, so it would have the card say 0% and paint 100% at once. `?? ` is not the answer either: a
non-numeric brightness would reach the emitter as NaN, propagate into the frame and run the visibility
sweep on NaN geometry. The value is clamped to [0,1] because an integration reporting 300 would
overshoot the authored glow length.

Safe because the caller has already established the entity is ON -- `_renderLightField` `continue`s
for anything that is not `on` (or a scene) before it reads the ratio -- so the fallback can never
light a dark plan.
Verified: an off light still paints 0. Two consequences worth knowing, both intended: an onoff light
now casts real wall shadows (its emitter frame grows from a 10%-reach stub, so walls stop being
culled), and `scale_with_brightness: false` users see no change at all, since that branch never read
the ratio -- which is also why it was the existing workaround.

## 8j. Max lumens

`lumens_overrides` is a per-entity map (entity -> number) saying what a bulb puts out at full
brightness (written `lumens: <number>` on the light's own `entities:` entry in the grouped form,
which setConfig unpacks into the map, §0). `LUMENS_DEFAULT` is 800 -- the figure on the side of a standard smart bulb -- and every
scale is a RATIO to it, so a card that never sets one renders byte-identically to before the feature
existed. Verified: absent, 800, 0, a negative and a non-number all paint the same 5076300 energy.
There is deliberately no upper clamp; the only validation is finite-and-positive, and a rejected value
is dropped so the entity falls back to the default rather than rendering something nobody asked for.

**The two exponents are not free, and the obvious reading of them is wrong.** Painted light is roughly
alpha x area and area goes with the square of the radius, so

    LUMENS_ALPHA_EXP + 2 * LUMENS_SIZE_EXP === 1

is what makes the plan receive as much light as the bulb emits. Taking alpha linearly from luminous
flux AND the radius from the inverse-square law -- each defensible alone, and the pair is what you
reach for first -- violates it badly: energy would go as the SQUARE of the ratio, and doubling a
bulb's lumens would put four times the light on the plan.

Within the constraint the split is a judgement. All of it on alpha (1, 0) is the most physical for a
fixed beam angle: twice the flux through the same solid angle is twice as bright over the same
footprint, and the pool only appears to grow because its dim edge crosses the eye's threshold. But
the request was explicitly that RANGE respond too, and a pool that never changes size does not read as
a brighter lamp. 0.5 / 0.25 gives both axes something visible while keeping the total honest.
Measured against a 1:1 plan: 200 lm -> 0.24x energy, 400 -> 0.50x, 1600 -> 2.12x, 3200 -> 2.95x
against lumen ratios of 0.25, 0.5, 2 and 4, with the radius moving 0.61x to 1.50x across that 16x
range.

**The invariant holds only while the alpha has headroom, and that is worth stating rather than
burying.** Alpha is clamped to 1 before the exposure multiply, so at the default intensity 0.7 the
flux term tops out at 1/0.7 -- a ratio of about 2.04, roughly 1633 lm. Measured: linear through 1200
(1.56x) and 1600 (2.12x), then the peak pegs at 229 and energy goes as the SQUARE ROOT -- 2000 gives
2.36x, 3200 gives 2.95x, 6400 gives 4.19x, so the last doubling buys 1.42x. Above saturation a
fixture keeps widening and stops brightening.

That is also precisely where the rejected pair (1 / 0.5) would have been the better one: with alpha
pinned, only area moves, and area-linear is energy-linear. The choice is a trade between the two
regimes rather than a strict win, and it is made deliberately for the band household bulbs actually
occupy -- roughly 400 to 1600 lm -- where this pair is right and that one would put four times the
light on the plan for a doubled bulb.

**And the constraint is a house rule on THIS axis, not a law the card obeys everywhere.** The
pre-existing current-brightness path multiplies alpha by the ratio AND the length by the ratio, so
for every shape whose height is `length` -- oval, semicone, beam, spotlight, bar -- painted energy
already goes as the ratio SQUARED. Measured on a beam: half brightness paints 0.225 of the light,
against 0.5 for linear and 0.25 for quadratic; `round` is the exception at 0.45, because its size
comes from `width`, which brightness does not touch. Retrofitting the constraint there would change
how every existing card looks, so it stays, and the asymmetry is recorded rather than hidden.

**`_lumenScale` returns the two multipliers already separated** because they land in different places:
`flux` multiplies the emitter's alpha, `size` multiplies its width AND its length. Both are exactly 1
for an unconfigured light, which is what keeps the feature invisible until used.

**It is NOT gated on `scale_with_brightness`.** That flag asks whether the pool should track the
light's CURRENT level; this is a fixed property of the hardware, true whether the bulb is dimmed or
not. Verified: with the flag off, 3200 lm still paints four times the energy of 800 lm. The two
compose rather than replace -- a dim 3200 lm bulb outshines a dim 800 lm one, and brightness still
matters at a fixed lumen figure.

**One seam.** The field scales `width` and `baseLength` in `_getFieldEmitter`, including the
no-emission-config branch that falls back to `light_field.radius`: a light diffusing on the default
radius alone is still a fixture with a lumen rating, and leaving it out would make the setting work
only for lights that happened to have a glow block. The alpha is clamped to 1 before the exposure
multiply, or a bright fixture would hand the canvas an out-of-range alpha. (Until v1.58.0 there was a
second seam: the per-element renderer scaled `gc` itself, in the resolved copy that turned
percentages into px, because every shape case in its switch read `gc.width` directly.)

`.harness/lumens.html` measures the invariant rather than asserting a pixel: `energyTracksLumens()`
sweeps five figures and checks energy follows the ratio and NOT its square, `defaultIsInvisible()`
pins the five ways of saying 800, `composesWithBrightness()` and `ignoresScaleFlag()` pin the
interaction with the light's level, `glowOnly()` checks that a glow-only card (`glow.enabled` with
`light_field` off) paints through the field (`_fieldActive`, no `.light-glow`) and paints exactly what
the same card with `light_field` on does, and `extremes()` runs 1, 50 and 100000 lm for finiteness and
for the hang the sweep is documented to be capable of (section 8b). `glowOnly()` replaced
`classicRenderer()`, which measured the per-element renderer's `.light-glow` box.

**What a card that used the per-element renderer sees now.** Every config keeps the set of lights it
projects (above); what changed is how they look, and all of it follows from the field's own model:
additive colour, exact shadows, the canvas under every marker, gradients that end at the shape's own
edge, no `blur` / `edge_softness`, no 400 ms opacity fade on a state change, and selection dimming as
alpha x0.3 (the old rule pinned other glows at `opacity: 0.3 !important`, which made a glow authored
below 0.3 BRIGHTER while something else was selected). A bare `glow: {enabled: true}` has
`params_set` false, so it becomes the `light_field.radius` pool rather than the old 60x80 px default
cone; nothing emulates that cone, because emulating it would make one config draw two different
things depending on whether `light_field` is on. On icon-only and minimal-ui cards a light the field
paints loses its `.light-halo`, as every light on a `light_field: true` card always did; a light that
does not project keeps its halo (the gate is per light, above). Per-entity emission keys under a card
`glow` with no emission key of its own are ignored (overrides never set `params_set`), where the old
renderer honoured them; the editor's per-entity Shape / Direction / Intensity rows seed the card block
before they write, so editing one makes all of them count. The gradient difference is analytic,
not measured: the per-element CSS gradients ran to the box's farthest corner (`SQRT2` x the field's
radius-1 gradient), so on the old renderer a shape delivered roughly 1.6-2x the light at
`edge_softness` 0 (smooth 1.77, linear 1.59, exponential 1.84, sharp 1.99; uniform 1.00).

**The light field.** One shared `<canvas class="light-field">` inside `#canvas`, between `.grid` and the `.light` markers, present while `_fieldCanvasNeeded`. `.light-halo` (the icon-only / minimal-ui colour carrier) is left off every marker the field paints, and off every marker of a `light_field.enabled: true` card while its field is live (the halo gate, above) — it is a second projected-light source, and left ungated it painted inside `.light`'s own stacking context (i.e. above the field canvas), double-glowing and escaping every wall. Each `.light` is its own stacking context, which is the structural reason the per-element glows (a `.light-glow` at `z-index:-1` inside it, until v1.58.0) could never merge — one surface fixes it. `_renderLightField()` draws every lit entity that `_lightProjects` with `globalCompositeOperation='lighter'`, so overlapping colours add.

Shadows are exact: `_computeVisibilityPolygon` sweeps rays at every wall endpoint (±epsilon, which lets the polygon round a corner) and every footprint vertex, taking the nearest hit. It runs in a per-light **affine frame** — `screen = L + R(direction)·diag(sx,sy)·local` — in which every glow shape is a unit primitive (disc / trapezoid / rectangle / 72-gon), so one code path covers all eight shapes. Sound because visibility is affine-invariant. `_getFieldEmitter` builds that frame and deliberately mirrors the box the per-element renderer's `_updateGlow` (removed in v1.58.0) gave each shape (size, direction, offsets, origin), so a glow config lands where it always did; only the gradient inside it ever differed (below). The gradient's radius is 1 local unit, the footprint's nominal edge, and it always was. The code used to scale the context around `createRadialGradient` to make it `SQRT2` (CSS `farthest-corner`), and `(50 + 40 sw)% x 70%` for `semicone`, but a canvas gradient is read through the transform in force when it is FILLED, not when it is created (the canvas spec says so, and Chrome agrees: a gradient created under `scale(2)` with r=10 has alpha 114 at 5px and 0 at 15px), so those radii never reached a pixel. `_fieldGradient` now creates radius 1 directly and paints the same pixels. Widening it would enlarge and brighten every glow on every existing card: a change of look, not a fix.

Frame sizes are quantized to 4px buckets. Solved polygons live in the card's own store,
`_fieldPolys` (least recently used goes first, 2048 entries). Its key is CONTENT, not a version:

- the occluder record's `token` (`_fieldToken`: interned per card, never reused), which names the
  exact pixel geometry of every candidate wall, so walls, rotation and rect are all in it;
- the states of only the doors within the light's reach;
- the exact frame and the footprint (`fpSig`).

That is every input of `_computeVisibilityPolygon`, so no clear is needed for a correct polygon and
none can produce a wrong one: after a clear every lookup misses and the solver gives the same polygon
again. `_dropFieldPolys()` empties the store, the per-slot records (`_visPolyCache`, now one record per
fill slot in front of the store, emptied past 4096), the token table (at most 64) and the per-polygon
bounds and `Path2D` (`_fieldPolyInfo`, the WeakMap behind `_fieldPolyMeta`) at exactly the six places `_visPolyCache` was always
cleared: `_invalidateLightField` (every setConfig), `_onCanvasGeometryChanged`, the wall editor's light
drag, `_addLightToPlan`, `_removeLightFromPlan` and `disconnectedCallback`. So a card holds what its
current layout uses, nothing is shared between cards, and nothing outlives a card. Within one layout
the key still pays: a door change re-solves only the lights within its reach, and colour, brightness
alpha and selection never re-solve. The origin is keyed exactly, not rounded to whole pixels, so the
key is right on its own whether or not a clear runs. (A slot record keeps its polygon alive after the
store has evicted it, so what one card can reference is 2048 stored plus up to 4097 slot records; both
go at the same six places.)

`_wallGeomVersion` is an FNV-1a hash of the wall coordinates rather than a counter, because the editor calls `setConfig` on every keystroke. Scheduling is rAF **plus a 250ms setTimeout backstop**: a hidden document may never run the rAF, and the pending-handle guard would otherwise deadlock every later request.

**A draw repaints only what changed.** `_renderLightField` keeps the finished draw's fills in
`_fieldPrev`. The next in-card draw repaints only the device-pixel union of the bounds of the fills
that changed, appeared or went (`_fieldDirtyRect`), and paints nothing when none did. It does this only
when the canvas, the config OBJECT (setConfig always builds a new one), the occluder record and a
global key are all unchanged. The global key is backing size, dpr, rect, `_fieldGen`,
`_wallGeomVersion`, door key, rotation, `document.hidden` and the walls' colour as the field resolves
it NOW: a CSS system colour (`CanvasText`) follows the card's `color-scheme` and `currentColor` its
text colour, both can change under an unchanged config (a theme switch, or the style pass that lands
just after the first draw), and a full repaint picks that up on every wall.

`lighter` rounds to 8 bits after every fill, so the rectangle has to receive the fills a full repaint
would give it, in the same order. `_paintFieldRegion` draws them on a full-size scratch canvas at the
same device coordinates, CLIPPED to the rectangle (an integer device-pixel rect), then the walls
unclipped, and copies the rectangle 1:1. The walls go onto the scratch in the colour the FIELD
resolved: the scratch is not in the document, so `CanvasText` under a dark scheme would be black there
and white on the field. It declines in favour of a full repaint when the fills meeting the rectangle
cost more than 85% of all fill area.

**The fill clip is a declared look change, not an exact repaint.** Unclipped, the rectangle matched a
full repaint exactly (0 differing pixels over 7 rectangles, GPU and software canvas). Under the clip
the same fills come out up to **16 premultiplied levels** (out of 255) off a full repaint. Measured in
Chrome against the unclipped build over 711 lockstep steps (25 runs of 11-77 steps, GPU and
software canvas, dpr 1.25-3): about 90.5% of the differing pixels are 1 level off and 97.4% within 2;
the largest sit on polygon and shadow edges (up to 16) and within a pixel of a wall (up to 13), while fill
interiors stay within 3. The maximum was 16 on the software canvas and 9 on the GPU canvas. Every
differing pixel was inside a rectangle repainted since the last full repaint, and none survived one.
The SIZE does not build up over successive partial repaints: each refill clears its rectangle and
composes it afresh, so a pixel holds what the last refill covering it left (a single refill already
reached 12 levels on the software canvas and 9 on the GPU one). The AREA does: the rectangles
accumulate until the next full repaint, so up to ~2,500 device pixels differed at once (median ~540
in a step that differed). A pixel keeps its difference until a full repaint reaches it, at most
`FIELD_PARTIAL_MAX` painting draws later. In exchange a software raster fills the rectangle rather
than each fill's whole area. The walls are never clipped (a clip moved their strokes by up to 91
levels), and the scratch stays full size (a rectangle-sized one shifts the gradients' dither).

**At most `FIELD_PARTIAL_MAX` (32) partial repaints in a row.** On one backend a partial repaint
differs from a full one only by the clip's own difference above. Chrome can also move the field or
the scratch alone between GPU and software raster (memory pressure, a lost GPU process) without the
card seeing it; the two then rasterise the same fills up to 13 levels apart, a seam at the
rectangle's edge. `_fieldPrev.partials` counts the partial repaints since the last full one, and the
next painting draw after 32 repaints in full, so the clip's difference and such a seam both last 32
painting draws at most. The count is NOT reset when the scratch is re-created (after 30 s without a
partial repaint, §8f): on a quiet wall tablet that is most updates, and re-basing there would make
them full repaints.

Always a full repaint, exactly as before:

- the editor canvas and wall mode, because hover, handles and selection are not in the key;
- a first draw;
- any size assignment, since `_sizeFieldCanvas` bumps `_fieldGen`;
- `contextrestored`, which bumps `_fieldGen`;
- a lost context;
- every draw that changes something while the document is hidden, and the first draw after it shows
  again (the `visibilitychange` handler bumps `_fieldGen`). While the page is hidden
  `_renderLightField` never takes the partial path, so a card in a background tab repaints each
  change in full, as v1.56.3 did, and nothing re-creates the scratch the hide dropped (§8f); the
  first hidden draw would be full anyway, since `document.hidden` is in the key. A hidden draw that
  changes nothing still paints nothing (v1.56.3 repainted it in full; the pixels are the same while
  the canvas keeps its content). Chrome may move a hidden canvas between GPU and software raster, the
  same fills differ by up to 13 levels between the two, and a platform may drop a hidden canvas's
  content. A card that drew nothing while hidden still has its pre-hide key, so without the bump it
  would patch a canvas that may no longer hold that draw;
- a change in what the walls' colour resolves to;
- the next painting draw after 32 partial repaints;
- a selection change that dims every light.

`_fieldPrev` is cleared at the start of every draw and stored only after it succeeds, so a throw can
never leave a half-painted canvas trusted.

Per draw, the door states are walked once, not once per light. Colours are memoised in `_fieldRGB`.
Each fill slot keeps its `CanvasGradient` per context (`_fieldGradient`). Each solved polygon keeps its
local bounds and a `Path2D`, weakly keyed (`_fieldPolyMeta`). The per-fill transform stays
`save/translate/rotate/scale`: one precomputed `setTransform` rounds the matrix differently, and it
moved up to 306 pixels by up to 6 levels on a ~60-light plan.

`light_field.render_scale` (opt-in, 0.25-1, default 1 = off; since v1.60.0 the editor's **Render scale** row under Diffusion, `cfgLfRenderScale`, offers Full (1) / 0.75 / 0.5 / 0.25 plus any other value the YAML holds, and Full deletes the key) paints the pools into a
buffer at that fraction of the backing store and stretches it over the canvas; the walls are then
stroked at full resolution (`_paintFieldScaled`). At 0.5 a whole draw costs about a quarter of a
full-resolution one, so partial repaints do not apply at a reduced scale; the nothing-changed skip
still does. The shadow edges soften: up to 30 premultiplied levels at 0.5, energy within 0.01%. That is
why it is not tied to `quality` and is never on by default. Wall mode and the editor ignore it. A
number above 0 is clamped to [0.25, 1]; anything else (absent, null, '', 0, negative, junk) means 1.
Turning it off again releases the buffer at the next in-card draw.

The occluder reach bound is `em.footprintMaxR` (computed once in `_getFieldEmitter`), NOT a hard-coded `SQRT2`: that constant is right for the trapezoid/rectangle footprints but `_normalizeCustomShape` clamps `custom_shape` radii to `[0, 2]`, so a `shape: custom` footprint reaches further and any wall between `SQRT2` and its real radius was culled while the sweep still drew out to it.

Wall edits are identified by GEOMETRY, not by index. A delta carries `from` (the wall's pre-edit coordinates) and the editor trusts `_src` only when the entry at that index still matches — because `_src` is null for anything drawn in the current session (it is assigned only when a saved config comes back through `_normalizeGlowWalls`, and HA's save round trip is async, so several strokes routinely land first). Resolving a null `_src` positionally rewrote the wrong wall, so the card and the saved config diverged and the walls jumped on reload.

`_normalizeGlowWalls()` accepts line segments (`[x1, y1, x2, y2]` / `{x1,y1,x2,y2}`), boxes (`{x, y, width, height}`) and polylines (`{points: [[x,y],...], closed}`), and stamps each output segment with `_src` (raw config index) and `_part` (which edge of a box/polyline).

**Wall drawing.** Editor-session state only, armed by the `spatial-card-wall-mode` window event (a *separate* event from `spatial-card-edit-mode`, whose handler dedupes on `active` and would swallow it). `_onWallPointerDown/Move/Up` run ahead of the normal canvas gestures. **Modifier policy: no modifier DRAWS, `Shift` MODIFIES.** Plain drag always draws, and `_wallStartPoint` latches the stroke's origin onto an exact existing corner within 15px (chain anchor first, then nearest endpoint), so running a wall out of a corner joins with no gap and without nudging that corner. `Shift`+drag is what grabs an endpoint or a wall body. The reverse made the commonest action the hardest: pressing a corner grabbed its handle instead of starting a line from it. Long-press-to-delete (`_armWallHoldDelete`) is armed on BOTH paths — touch has no Shift — and on the draw path it discards the pending draft stroke first, which is safe because that stroke is always the last entry. Edits apply to `_draftWalls` locally first, then emit a `spatial-card-wall-delta` (`add`/`update`/`delete` + `_src`/`_part`) — never a snapshot, since the card's list is the normalizer's output and echoing it back would quadruple the user's list and destroy their boxes. `SpatialLightColorCardEditor._applyWallDelta` explodes a box/polyline only when one of its edges is actually dragged. Wall undo is a separate stack (`_wallHistory`) from position undo.

## 8c. Full-size wall editor

HA's edit-card dialog gives the preview a narrow column (~250px in a typical two-pane layout), which is unusable for tracing a plan, and that dialog's layout cannot be restyled from inside the card's shadow root. So arming wall mode also puts up `.wall-editor-overlay`, carrying the plan at up to 96vw with its real aspect ratio (`_wallEditorAspect`, from the measured image).

It is a **`<dialog>` opened with `showModal()`**, NOT a `position: fixed` div. That distinction is load-bearing: HA's edit-card dialog animates with a `transform`, and a transformed (or `filter`ed, or `contain: paint`) ancestor becomes the containing block for fixed descendants — which pinned the overlay to the size of the little preview card, i.e. exactly the thing it exists to escape (measured 820x188 instead of the viewport). Top-layer elements ignore ancestor containing blocks, overflow and stacking entirely, and `showModal` additionally makes the preview behind inert so it cannot steal the gesture. The UA supplies `display:none` when closed, so only `.wall-editor-overlay[open]` carries the flex layout. Opening goes through `_openWallEditor()`, never a bare `showModal()` during render: `showModal` throws `InvalidStateError: The element is not in a Document` when the tree is detached, and `_renderAll` legitimately runs detached because HA sets config and hass on a preview card BEFORE appending it. So it retries when not connected (rAF **plus** a 120ms timeout, since a hidden document may never run the frame callback) and again from `connectedCallback`; failures warn with the build string instead of being swallowed, and it measures itself afterwards. That check returns at once when the dialog is `:modal`, because nothing can box in the top layer. Only when it is not (showModal threw, or the engine has no `:modal`) does it warn, and then only if the dialog is short of the viewport in BOTH axes: under 90% of the width AND under 90% of the height. Up to v1.59.0 it tested the width alone, and since the dialog is `width: fit-content` under a 95vh cap, a height-limited plan gave a narrow dialog on any wide screen and the warning fired on every open at 1440x800 and 1920x1080 (v1.60.0, `.harness/wall-editor-warning.test.js`). `SpatialLightColorCard.BUILD` is printed in the console banner so a cached copy is identifiable.

**Right-click deletes a wall (mouse only).** Handled in the POINTERDOWN handlers, not on `contextmenu`: only pointerdown carries both `pointerType` and `button`, so "mouse only" is a fact rather than a guess -- Android's long-press raises `contextmenu` with nothing to distinguish it from a real right-click, and binding there would delete a wall twice over since the hold timer already handles touch. It also fixed a live bug: the overlay stage's pointerdown listener had NO button guard, so a right-click was starting a draw. `_handleWallRightClick` repairs the selection index before removing, since indices shift down past the removal.

**Zoom changes the stage's LAYOUT SIZE, not a transform** — `width: calc(100% * var(--we-z))` inside a
clipping viewport. A transform looks equivalent, and `getBoundingClientRect` includes it either way, so
every gesture measures correctly under both. It was built as a transform first. But the compositor
rasterizes a transformed layer at its LAYOUT size and scales that bitmap up, so the canvas kept its
small raster no matter how large its backing store: measured at 521%, layout 209px, visual 1087px,
backing 2173px — 10.4 device pixels of canvas squeezed into each laid-out pixel and then blown back
up. Every label went soft. Laying the stage out at full size costs a reflow per zoom step and makes
text render at the resolution it is actually displayed at (layout == visual, 2 device px per visual px
at every level).

**The canvas covers the VIEWPORT, not the plan.** Laying the stage out at full size fixed the
text the STAGE draws, but the canvas on top of it was still sized to the whole zoomed plan -- and
`_sizeFieldCanvas` enforces `light_field.max_pixels` (2.6M), so the further in you zoomed the further
its resolution fell: on a 1330x665 viewport, 1.0 device px per CSS px at 2.2x and 0.5 at 5.21x, a
quarter of the display. The labels are `fillText` at a fixed 11px, so they went soft exactly as
reported, and the first two attempts at this missed it because the harness viewport was small enough
that the whole zoomed stage stayed under the budget.

`_renderLightField(canvas, rect, view)` takes a `view` of `{canvasRect, panX, panY}`: the canvas is
sized from `canvasRect` (the viewport) while the drawing still measures against `rect` (the zoomed
plan), and `ctx.translate(panX, panY)` says which part of the plan the window is over. The canvas is
therefore a SIBLING of the stage inside the viewport, not a child of it, and is `pointer-events: none`
so the stage keeps every gesture. Nothing in the gesture path moved: it all measures
`_wallSurface()`, which is the stage.

The editor canvas gets its own budget (`EDITOR_PIXEL_BUDGET`, 8M) because the card's exists to stop
MANY cards on a phone each claiming a large backing store, and the editor is one surface that can
never exceed the screen. Without the override a 1330x665 viewport at dpr 2 still wanted 3.5M and was
trimmed to 1.71. Measured after: 2.00 device px per CSS px, and the same backing store at 1x, 2.2x,
4.8x, 5.21x, 9x and 12x.

The plan IMAGE is a different matter and not fixable here: at 521% a raster plan is being asked for
five times its native width, and `_warnIfPlanUpscaled` only measures the card's own canvas. An SVG
plan re-rasterizes at the zoomed layout size and stays sharp.

**The zoom is parked with the editor, like the mode.** It lives on the card, and HA replaces the card on
every config change — which every committed wall and every dropped light causes — so committing
anything zoomed you straight back out. `_applyWallZoom` broadcasts `spatial-card-wall-view`, the editor
stores it without rendering, and the hello reply hands it back beside the mode. A fresh open still
starts fitted, because that path is the wall-mode event rather than the handshake.

That reset needs the PREVIOUS value of `_wallEditMode`, captured before the handler assigns it —
reading it afterwards always said "already open", so the guard never fired and reopening kept the old
zoom.

**The tap-vs-draw threshold divides by the zoom.** It answers a question about the GESTURE — did the
hand move or did it tap — and that is a fixed number of screen pixels however far in you are. It is
computed from the rect diagonal, and the rect grows with the zoom while the stroke stays the same size
on screen, so the bar rose as you zoomed: at 5x you had to drag five times as far to draw anything, and
every short line was taken as a tap and selected the wall underneath instead — precisely when short
lines are the point. Divided by the zoom it is a constant 4 screen px at 1x, 1.8x, 3.3x and 6x, and the
shortest drawable line goes from 2.29% of the plan at 1x to 0.26% at 11x.

The other thresholds were already right, because they are constants in px rather than fractions of the
diagonal: `_hitTestWall`'s 10px, `_wallJointsAt`'s 1.2px and `_hitTestLightOnStage`'s 18px all divide
by the same grown rect and so stay fixed on screen.

The viewport's edge is an INSET shadow rather than a border: a border sits outside the content box, so
the stage came out 2px smaller than the aspect-ratio box and the plan was drawn at a slightly wrong
shape.

`_setWallZoom(z, at)` solves for the pan that keeps the point under `at` fixed, which is what makes
wheel-zoom pull the plan toward the cursor rather than drift from it, and `_clampWallPan` stops the
plan being dragged off its own viewport. Pan is middle-drag or Ctrl/Cmd-drag — plain drag draws, Shift
moves a corner, Alt ignores snapping, so those were the free gestures.

**The inspector has a fixed min-height for a reason.** It grows when a wall or light is selected, and because `_sizeWallEditor` measures the chrome, that growth shrank the stage — mid-gesture, so the plan jumped under the pointer at the exact moment you grabbed something. Measured: 275x137 to 255x127 on select. A stable height costs a few pixels and keeps the plan still.

**Cancel is a restore, not a close.** Wall strokes and light drops commit to config as they happen —
that is the whole delta protocol — so by the time the button is pressed there is nothing left to
"not save". The EDITOR snapshots `positions`, `canvas_elements` and `glow_walls` when the modal opens,
and `spatial-card-wall-cancel` puts them back and fires one `config-changed`. The card only sends the
event and exits; it owns none of the revert. Both undo stacks are cleared with it, or an undo would
restore the half-edited plan the user just rejected. Closing any other way (Done, Escape, the mode
switch) drops the snapshot, so a later Cancel cannot revert a session already accepted.

**The mode survives the preview rebuild, and that takes a handshake field.** HA recreates the preview
card on EVERY config change — including the one a light-drag commit causes — and the rebuilt card
asks any live editor for state via `spatial-card-preview-hello`. That reply carried `editPositions` and
`wallActive` but NOT the mode, so dropping a lamp flipped the modal straight back to Walls. The editor
now remembers `_wallDrawMode`, hands it back on the reply, and updates it when the card's own header
switch broadcasts a change — the card's wall-mode handler dedupes on `active`+`editorId`, so that echo
cannot loop.

**Sizing: the stage's HEIGHT drives, the width follows from the ratio.** `height: min(95vh - chrome,
95vw / ar)` with an `aspect-ratio` means the width is derived and cannot disagree with the plan's shape;
capping the width instead let `max-height` fight `aspect-ratio` and skewed it. `--we-chrome` is
MEASURED by `_sizeWallEditor`, not assumed: the wall inspector appears and disappears with the
selection, so the non-stage height is not a constant. The dialog is `width: fit-content` so a portrait
plan no longer sits in a band of empty backdrop, and the hint line carries `width: 0; min-width: 100%`
so its max-content width does not set the dialog's — without that a 1:2 plan got a 916px dialog around
a 287px stage.

**The modal has two modes.** `_wallEditorMode` is `'walls'` or `'lights'`, arriving on the `spatial-card-wall-mode` event's `mode` field and switchable from the header. In lights mode the canvas light handles become the subject: bigger, labelled, and hit-tested by `_hitTestLightOnStage` (they are canvas drawings, not DOM markers, so hit testing is ours). Dragging writes `_config.positions` and commits on pointerup over the EXISTING `spatial-card-positions-changed` channel the editor already listens on, so no new protocol. Positions feed the field's emitter, so a drag clears `_fieldOccluders` and drops the card's solved polygons (`_dropFieldPolys`): every light of this card re-solves on the next draw, as before.

### 8c-i. Adding and removing lights in the full-size editor

The modal could MOVE lights and nothing else; putting one on the plan or taking
one off meant closing it and going back to the Entities list. Both now live in
the Lights-mode inspector: a picker on one row, and `Remove` on the selected
light's row.

**The picker is always on screen, and that is a layout constraint rather than a
preference.** Selecting a light happens on the POINTERDOWN of a drag, so an
inspector that grew at that moment would shrink the stage and pull the plan out
from under the finger -- the exact jump the panel's `min-height` exists to
prevent. A picker that appeared only when nothing was selected would therefore
have cost a plan-jump on every grab. Measured across no-selection -> selected ->
deselected: inspector 85px, stage 264.6px, stage top 191.1px, all three constant.

The selection row carries its own `min-height` (`.wi-lightrow`, 27px) for the
other half of the same problem: a 12px hint line and a row of 25px buttons are
not the same height, and the row swaps between them on exactly that pointerdown.

**It costs the chrome, not necessarily the stage.** `--we-chrome` goes 194 ->
253px with a realistic 56px `ha-entity-picker` in the row, but the stage is
`min(95vh - chrome, 95vw / ar)` -- on a 2:1 plan in a 1313px window the WIDTH
term binds and the stage stayed 265x529 either way. On a plan where the height
term binds it costs the picker's height, which is the price of not jumping.

**`_syncLightInspector` rebuilds only what changed, because the drag calls it
every frame.** `_onLightStagePointerMove` re-syncs the inspector to keep the
coordinates live, and the walls branch's `host.innerHTML =` per frame would have
remounted the entity picker (closing its dropdown mid-choice) and re-bound the
buttons under the pointer. The mode row is written once per MODE, the selection
row once per ENTITY, and the coordinates are a `textContent` write. Measured over
12 pointermoves: the input element is identical throughout, a half-typed value
survives, and the coordinates still track (30.0%,40.0% -> 52.0%,51.0%).

**PICK, THEN CLICK WHERE IT GOES.** The first version dropped the new light at the
centre of the view and selected it, and that was reported as *"it appears somewhere
on the map and we gotta look for it"*. The report is right in a way the measurement
missed: the centre is a guess, `_freePlanSpot` walks AWAY from it the moment it is
occupied, and nothing on screen says in advance where the marker is going to be.

Picking an entity now ARMS a placement (`_pendingLightAdd`) and the next click on
the plan is what adds it. Nothing is written to config in between -- measured: the
entity list and the position map are byte-identical from the pick until the click.

**The arm is static, for the same reason the selection is.** It is a user intention
that has to outlive a preview-card rebuild; an unrelated config change between
picking and clicking would otherwise drop the pick with no explanation.

**The commit is on pointerUP, not pointerdown**, which is what makes it work on
touch: press, see the ghost, slide to adjust, lift to drop. On a mouse the hover
already previews and a click is a press and a lift in the same place. Only the
pointer that pressed on the stage commits (`_placePointerId`), so a stray lift from
somewhere else cannot drop a light wherever the ghost happens to be.

**The ghost is drawn from the SNAPPED point**, so the preview and the drop are one
piece of arithmetic rather than two guesses -- dashed and hollow so it cannot be
mistaken for a marker that is already there, with a crosshair because a ring alone
does not say which pixel is meant. Measured by summing a 44px box of the editor
canvas: 0 before arming, 827806 with the ghost on it, 0 again where it left, and 0
after Cancel. Two hover points inside one grid cell preview identically.

**`_snapPlanPoint` is one function because the drag and the drop have to agree
about where the lattice is.** The drag's inline snap was lifted into it rather than
copied. Measured on both paths at the same click: 225px, 75px on a 25px grid, and
`Alt` gives the exact point on both.

**Not crosshair for the armed cursor.** The viewport already wears one at all
times, so the first rule shipped a state with no outward sign whatever -- found by
measuring the armed and idle cursors and getting the same answer. It is `copy` now,
and the probe asserts the DIFFERENCE rather than the value.

Escape cancels the pending pick before it ends a wall run or closes the modal: it
is the innermost thing the key can mean. A non-left mouse button on the stage
cancels too, matching what every other button does on that surface.

`_freePlanSpot` survives as the **Centre** button -- the keyboard's way in, since
everything else here needs a pointer on the plan. It still steps clear of what is
already there, `LIGHT_ADD_GAP` (5%) at a time, as a bounded raster scan.

Measured at 3.2x with the view panned off-centre: a click at screen (189, 299) put
the marker back at exactly screen (189, 299), i.e. zoom, pan and the plan's own
scale all unwind correctly -- `_wallPointFromEvent` is the one function that knows
about them, and the placement goes through it like every other gesture here.

**The selection is static for the same reason the wall selection is.**
`_lightEditorSelection` mirrors `_lightStageSelected`, because an add, a removal
OR A DROP fires config-changed and HA hands back a brand-new preview card. That
last one was already true before this change: finishing a drag emptied the
inspector. Restored on the same path as the wall index, and validated against the
current entity list rather than trusted.

**The card says what the list IS; the EDITOR decides what removing takes with
it.** `entities` rides `spatial-card-positions-changed` -- that event already
means "the card edited the plan's layout" and every field on it is optional, so a
second channel would have been a second subscribe, a second teardown and a second
thing the hello handshake has to survive. The card removes the entity and its
position; the editor diffs the list and prunes.

**A light's settings go with its LAST row, never with one of two** (v1.60.0). An id
listed twice is two markers with one set of settings (pack writes them on the first
occurrence, §0 rule 2). The Entities list's remove button used to prune on every
removal, so taking out the duplicate row stripped the position and every override
from the row that stayed. It now prunes only `if (!this._config.entities.includes(entity))`
after the splice. The full-size editor already had the right shape: its
positions-changed handler prunes the set difference (`gone`), and the card's
`_removeLightFromPlan` drops every row of that id at once, so the prune there is
correct. Any new removal path must prune the same way, on what is no longer listed.
`.harness/entity-remove.test.js` pins both routes with synthetic ids.

`SpatialLightColorCardEditor.ENTITY_KEYED_OVERRIDES` is the one list of every map
keyed by entity id, and it exists because THREE things have to agree about what an
entity owns: removing one, the Cancel snapshot, and the position undo stack. The
Entities list used to be the only one that knew, as eleven hand-written `delete`
lines -- two of those maps were added this year, and a third added later would
have been remembered at one site and forgotten at the other two. Verified: the
list's own Remove still prunes label, colour and lumens overrides, and so does the
modal's. Since v1.59.0 the card's `ENTITY_SETTING_KEYS` (§0) names the same eleven
maps for unpack and pack, in write order; `entities-grouped.test.js` S3 fails if
the two lists disagree, so a new map goes into both. `_pruneEntityKeys` and the
entity snapshot (`_entityStateSnapshot` / `_applyEntityStateSnapshot`) also carry
the light's unknown entry keys (`_entityExtras`, §0).

**Cancel had to learn the entity list, or it was not a cancel.** The snapshot held
`positions`, `canvas_elements` and `glow_walls` -- so a light added or deleted in
the modal survived the revert. It now snapshots the entity state through the same
helper. `undefined` for a map that does not exist is load-bearing: restoring has
to DELETE the key rather than write `{}`, or cancelling in a config that never had
a `positions` block leaves one behind. Measured both ways -- a full revert
(entities, positions and all three override maps byte-identical), and a
positions-less config where the key is gone again afterwards.

**The undo stack carries the whole entity state, not just coordinates.** An undo
that put the positions back and left the list alone would restore a light with
nowhere to be, or strand a position for a light that is gone. It re-renders the
EDITOR only when the list actually changed -- `Ctrl+Z` repeats, and rebuilding the
form for a coordinate is churn. Measured: undo of an add removes the entity AND
its position, redo restores both; undo of a removal brings the light back with its
label and colour overrides.

**The Entities list behind the modal is re-rendered explicitly**, because nothing
else will: `_fireConfigChanged` sets `_configFromEditor`, so HA's round trip
through `setConfig` returns early by design (after unpacking the grouped config it
emitted back into the flat model, §0). Verified the new light appears as a
list row while the modal is still open.

**Report last, paint first.** `_addLightToPlan` and `_removeLightFromPlan` update
their own card and only then emit. The editor answers synchronously and HA
replaces the preview card inside that call, so anything scheduled after the emit
is work queued on a card that is already gone.

**HOME ASSISTANT DEEP-FREEZES THE CONFIG, and `entities` was the one field the
card held BY REFERENCE.** v1.51.0 shipped with `this._config.entities.splice()`
and it threw `Cannot assign to read only property '8'` on the first Remove on a
real dashboard, while all thirteen probes passed.

Every other key in `setConfig`'s `this._config = {...}` is normalized into a
fresh value -- `positions` is rebuilt entry by entry, which is exactly why
dragging a light had always worked -- and `entities: config.entities` was the
single line that handed the caller's own object straight through. Nothing in the
card had ever written to it in its whole life, so the sharing was invisible until
this feature. Audited the rest afterwards: every other in-place write to a
`_config` collection is in the EDITOR class, whose `_config` is a
`JSON.parse(JSON.stringify(...))` deep clone (of the unpacked config since
v1.59.0, §0), so the card had no other exposure. `unpackEntities` itself
builds a new config and a new `entities` array and writes nothing it was given.

Fixed in BOTH places, deliberately. `setConfig` now `.slice()`s, which protects
the whole card rather than two methods; and the two writers build a new array
(spread, `filter`) instead of mutating, so they are correct whatever `_config`
was built from. Either alone would have fixed the report.

**The harness was the real failure, and it is fixed at the boundary.** It passed
`JSON.parse(JSON.stringify(CONFIG))`, which is a faithful copy of the SHAPE and
not of the CONTRACT -- HA calls `deepFreeze` before `setConfig`. `light-add.html`
now freezes what it hands both the card and the editor, and `configIsFrozen`
asserts the card received a frozen object, that its own array is a different one,
and that the copy is writable. Remove the `.slice()` and `cardOwnsItsArray`
flips. The general lesson: a harness that clones where the host freezes is
testing what a clone permits, not what the host does.

`.harness/light-add.html` holds all of it: `armThenPlace` (nothing added until
the click, and it lands there), `ghostFollows`, `placeCancel` (the button and
Escape, neither adding anything), `placeCentre`, `snapsToGrid`, `addOne`,
`addSeveral` (three clicks, three places), `removeOne`,
`cancelRestores`, `cancelDeletesInvented`, `undoAdd`, `undoRemove`, `panelStable`,
`pickerSurvivesDrag`, `addFromZoom`, `listStillRemoves`, `addDuplicate` (adding
something already on the plan selects it rather than doing nothing visible) and
`wallsUntouched`. `all(only)` takes a slice, because the full set overruns a
single browser call.

### 8c-ii. The Rooms overlay

**Room tap shipped (v1.53.0) with no way to SEE the rooms in the editor**, which the approved
mockup had and the release left out; asked for straight away ("how do I see the zones/rooms in the
editor"). A **Rooms** toggle in the full-size editor's header, present only when `room_tap` is on.

**Its state is static** -- `_roomsOverlay` and `_roomsOverlayPick` -- for the reason every other
editor selection is: each committed wall replaces the preview card. Measured: draw a wall across the
Patio, the card is replaced, the overlay is still up and reads `60 walls · 12 rooms`.

**It shows the rooms as they are NOW**, which is the one way it deliberately differs from the
dashboard: `_roomsOverlayModel` reads `_wallList()` (draft walls included) where `_roomModel` reads
only the saved ones, so you can watch a fix take effect. Everything else is shared -- the same static
model, the same `_roomLights()` list (extracted from `_roomModel` so the two cannot disagree about
membership), the same aspect, dividers and doorway flag. Mid-stroke the walls change every frame and
a re-cut costs ~15ms, so the previous model is kept while `_wallDrawState` is live; outlines are cached
by label set, so a light drag (which re-runs membership, ~6ms) re-traces only a room whose shape
changed. Draw cost measured at ~1.2ms.

**The model hands doorways out as `[x, y]` pairs**, and the first version read them as `{x, y}`:
every doorway drew as nothing and hit-tested as NaN, so a tap on one read "Outside". The model object
converts them once.

What is drawn, under the light handles: each room filled in its own hue (golden-angle spacing, so
neighbours never come out as near-twins), dead spaces hatched, implied doorways dashed in the
selection colour, dividers dashed white, and a red dashed ring round any selectable light no room
holds. Names go ABOVE the handles (`_drawRoomsOverlayLabels`), because in Walls mode the handles are
reference points and a name half under one cannot be read. A name sits at `roomAnchors`: the cell of
the room's own label farthest from anything else, by a two-pass city-block chamfer (the cells are
square in real space).

**A tap in Walls mode that finds no wall asks about the room** (`_pickRoomAt`): a doorway or divider
within 10 screen px first, else the room, the light-less space or the outside under the point.
Selecting a wall clears the room pick and vice versa; a tap on a wall still selects the wall, so
nothing the wall editor did before has changed.

**The tap is resolved at the RAW press point** (`_wallDrawState.tapAt`), never at the stroke's start.
`_wallStartPoint` latches the start onto a corner up to 15px away, which Alt does not undo, while the
wall hit test used the raw point -- so a tap 10-15px from a corner missed the wall and was then
resolved ON the corner: across the wall in the next room, or on a doorway's end (review finding,
measured: a tap inside Hotbox reported Kitchen). The harness had missed it because its taps carried
Alt at 5x zoom; `overlayRawTapPoint` taps without Alt at 1x.

**The pick is a PLACE, not an id.** `_roomsOverlayPick` holds a plan-percent point, and
`_roomsResolvedPick(model)` classifies it against whichever model is current, cached on that model.
Labels are flood-fill numbers that renumber on any wall edit, doorways and dividers are list indices,
and the pick is static across card replacement -- so a stored id went on describing whichever room
inherited the number (measured: Kitchen's label went 4 -> 3 after deleting the Patio's outer wall,
and the panel read WorkShop). Asking again at the same spot describes what is there now.

The Rooms toggle rebuilds the inspector only when its panel depends on the overlay; a selected
wall's panel does not, and rebuilding it dropped an "It's a door" tick that had no entity yet. In
Lights mode the names are drawn UNDER the handles and the pending-add ghost, since those are what you
drag there. Dividers are counted and numbered by their `room_dividers` ENTRY (`_src`), not by
normalized segment -- a polyline divider is several segments. A dead space that holds only exempt
lights is "Not a room" with those lights named, not "No lights here", and they count as skipped.

**The inspector box is FIXED-HEIGHT** (`.wi-rooms`, 59px, scrolling inside), and that is the §8c rule
again, found by measurement: the first version let the summary set the height, the summary is three
lines in a narrow dialog, `_sizeWallEditor` took it out of the stage, and the stage went from 43px to
3px tall. At a 1280x800 window the stage measures 293px in the summary, room and doorway states alike.

Names in the inspector come from `friendly_name`, never `_generateLabel` -- `label_mode: none`
legitimately makes that empty, which printed "Skipped: , ." on the owner's own config. A room only
suggests a divider when it holds two REAL areas; lights with no area say nothing about where a room
ends. Every interpolated value goes through `_escapeHtml`.

`.harness/rooms.html` (local only) pins it: `overlayToggle` (the summary counts on the real plan),
`overlayPick` (kitchen, salon, outside, doorway, divider -- zoomed in first, because in a narrow pane
every floor point is within 10px of a wall), `overlaySurvivesRebuild`, `overlayLightsMode`,
`overlayAbsentWithoutRoomTap`, `overlayPaints`, and one per review finding: `overlayRawTapPoint`, `overlayPickFollowsEdits`, `overlayToggleKeepsDoorTick`, `overlayDividerEntries` and `overlayDeadWithExempt` (share of pixels changed, not total brightness --
a translucent tint barely moves the sum -- plus the stage height across taps).

### 8c-iii. Drawing room dividers

Asked for as soon as the overlay could show them ("we need to draw them in editor"). A third mode,
**Walls | Dividers | Lights**, present only with `room_tap`.

**One seam, not a second editor.** `_wallLayer()` is `'dividers'` in that mode, and `_wallList()`
then hands back `_draftWalls || room_dividers`. Every wall gesture -- draw, chain, Shift-drag an end
or a body, joints, hit tests, right-click / long-press / Delete-key delete, tap-to-select -- already
worked on whatever `_wallList()` returns, so none of them learned that dividers exist. The commit
writes `_config[room_dividers]` and the delta carries `layer: 'dividers'` (absent for walls, so an
older editor reads a wall delta unchanged); the editor's `_applyWallDelta` routes on it, through the
same identify-by-geometry and box/polyline explosion.

**`_liveWalls()` is the other half, and the dangerous one.** `_prepareOccluders`, `_drawFieldWalls`
and `_invalidateWallGeometry`'s hash read `_draftWalls || glow_walls` directly -- in Dividers mode the
draft IS a divider, so a stroke in progress would have cast a shadow and been drawn as a wall. They
read `_liveWalls()` now: the real walls, draft included only while walls are the layer. Measured:
`glow_walls` stays 59 through a divider draw, the card's `_liveWalls()` equals its `glow_walls`.

**Snapping, Dividers mode only:** divider ends first (so dividers chain), then the real walls -- the
nearest point ON the wall under the pointer, or that wall's corner only when the corner is within ~3px
of the wall point. A divider usually meets a wall partway along, and one that stops a few px short
leaks and splits nothing. The first version let any corner within 11px win outright, and review
measured the Patio stroke at y=31.6 being saved as 31.6 -> 29.14: a straight stroke came out slanted
because a corner 7px off beat the wall directly under the pointer (`divStraightSnap` now asserts both
ends land at y=31.6 on x=0.57 and x=18). A point 4px beside the longest wall lands at 0.00px; the same
point in Walls mode is not body-snapped (Walls mode is unchanged). Alt disables it as it does for
walls.

**A mode switch clears the hover index**, because Delete acts on it and it indexes whichever list the
pointer was last over: switching Dividers -> Lights and pressing Delete removed an unrelated real wall
(reproduced in node), and the mirror case a divider. Delete never acts in Lights mode at all, where
nothing maintains the index. A divider being read about in Walls mode (Rooms on) becomes the SELECTED
divider when you press Dividers, instead of a panel telling you to switch to the mode you are in.
Dividers are counted and numbered by ENTRY everywhere (`_dividerEntries`: contiguous numbers, a
session-drawn segment with no `_src` counts on its own), so the header, the panel and the Rooms
summary agree on a polyline divider. Turning rooms off in the editor drops the `room_dividers` steps
from the wall undo/redo stacks -- dividers cannot be seen then, so Ctrl+Z must not change them.

**The overlay is forced on in Dividers mode** (the rooms are the subject), the Rooms toggle shows
active and disabled, and dividers are drawn LIVE from `_wallList()` -- the model keeps the previous
rooms mid-stroke, but the line must follow the hand -- with grab handles and the selected one in gold.
Walls stay drawn but lose their selection and handles. A selected divider gets its own panel in the
same fixed 59px box as the rooms panel, so switching between them cannot move the plan.

**Undo knows WHICH list.** History entries are `{key, v}`, `v: null` for a list that did not exist,
and `_restoreWallHistoryEntry` deletes the key in that case; old bare-array entries still read as
walls. History is pushed BEFORE `_applyWallDelta` creates the list -- the first version created it
first, so undoing the first divider left `room_dividers: []` (caught by `divUndoFirstRemovesKey`). An
emptied list is deleted rather than kept as `[]`. Cancel's snapshot carries `room_dividers` too,
`undefined` when absent, at both open sites.

The header now WRAPS: with three modes, Rooms, zoom and two buttons, an 800px window crushed the
title into three lines and clipped the last mode button ("Ligl"). Every group keeps its size; only the
count gives way, with an ellipsis.

`.harness/rooms.html` (local only): `divModeShows`, `divDraw` (across the Patio, both ends land on its
walls at x=0.57 and x=18, 11 -> 12 rooms, walls untouched), `divSnapsToWalls`, `divSelectDelete`,
`divShiftDrag`, `divUndoRedo`, `divUndoFirstRemovesKey`, `divCancel`, `divWallsModeStillWalls`,
`divAbsentWithoutRoomTap`, and per review finding `divHoverNoCrossDelete`, `divPickCarries`,
`divStraightSnap`, `divEntryCount`, `divHistoryDroppedWithRoomTap`. Probes that should snap must NOT carry Alt -- the first `divDraw` did, and
"failed" with both ends left short of the walls.

**List selection highlights the plan.** The editor's `toggleExpand` broadcasts `spatial-card-highlight-entity`; the card honours it only inside the editor preview and toggles `.light.editor-highlight` (gold, deliberately not the selection colour). `_applyEditorHighlight` re-runs after every `_renderAll`, since that rebuilds the markers.

**Wall inspector.** A tap on a wall in the wall editor selects it (`_selectWall`) and `_syncWallInspector` populates a panel imperatively -- NOT through `_renderAll`, which would destroy and recreate the open `<dialog>` on every selection. The tap gesture was previously wasted: a sub-threshold stroke was discarded and nothing happened, so `_wallDrawState.overWall` records what the press landed on and pointerup selects it. The selection is mirrored onto the static `_wallEditorSelection` because HA replaces the preview card after every config change -- without that, ticking "it's a door" deselected the wall before an entity could be chosen. `_mountWallEntityPicker` uses `ha-entity-picker` when HA has upgraded it (always true, since the wall editor only opens from the card editor) and falls back to a text field.

Door edits ride the ordinary `update` delta with a `door` field; `undefined` means "geometry only, leave the door alone" and `null` clears it. Both the single-update and `update-many` paths now go through `_applyOneWallUpdate` -- writing the single case inline is what silently dropped door config.

**Doors.** A wall with an `entity` only occludes in one state. `_normalizeGlowWalls` stamps `_door: {entity, blocks_when}` onto every emitted segment (so a box/polyline door applies to all its sides), and `_wallBlocks(seg)` decides per frame. Domain semantics are explicit because "open" is spelled differently per domain and a door `binary_sensor` reads `on` when OPEN, so `blocks_when: closed` blocks on state `off`. Unavailable/unknown/missing entities BLOCK -- a plan springing a hole because a sensor dropped off the network is worse than one staying solid.

Three places have to know, or the feature is inert: `_prepareOccluders` skips non-blocking walls AND includes `_wallDoorStateKey()` in its cache key; `_visibilityPolygonCached`'s key includes the states of the doors within THAT light's reach (`_fieldDoorsInReach`), because a door change alters no geometry and the occluder token alone would serve a stale polygon; and `_isRelevantHassChange` watches `_wallDoorEntities()` (through `_watchedEntityIds()`, memoized on the `glow_walls` array's identity: every card-side wall edit, door included, commits a NEW array through `_commitWalls`), without which `updateLights` never runs on a door change and nothing redraws at all. `_fieldDoorsInReach` must stay the solver's own cull, number for number: the same local transform, the same reach bound and the same degenerate drop. A door the solver can see but the key cannot would be a stale shadow. So a door change re-solves only the lights within the door's reach, not every light on the plan. `_drawFieldWalls` draws open doors dashed at reduced alpha.

**Corners are joints.** `_wallJointsAt(point, rect)` collects every wall endpoint within 1.2 screen px of a point, and an endpoint drag moves all of them, so dragging the corner of a traced room does not tear it open. The dragged joint's wall indices go into `_wallDrawState.skip`, which `_snapWallPoint` accepts as a Set so the corner cannot endpoint-snap onto itself. A multi-wall drag commits as ONE `update-many` delta rather than N updates, so the editor writes history once and fires one `config-changed`; `_applyOneWallUpdate` resolves each item's index by geometry at the moment it is applied, which matters because exploding a box mid-batch shifts every later index.

**Teardown must never look like a user close.** `disconnectedCallback` deliberately does NOT call `overlay.close()`: removing the element already drops it from the top layer, and removal does not fire `close`, whereas `close()` DOES. Since HA replaces the preview card after every config change, that turned drawing one wall into a torn-down modal -- draw, save, preview replaced, the OLD card's teardown "closes" its dialog, `_exitWallMode` broadcasts `active:false`, the editor clears its state, and the replacement card asks and is told wall mode is off. A `_wallEditorTeardown` latch guards the `close` handler as well, cleared in `_renderAll` and `connectedCallback` so it cannot go stale and suppress a genuine dismissal.

`_exitWallMode()` is the single exit path, reached by Done, by Escape and by the dialog's own `close` event; the `cancel` handler swallows the FIRST Escape while a run is in progress so it ends the run rather than closing the editor.

`_wallSurface()` is the single seam that makes this work: every wall gesture already operates in canvas PERCENTAGES, so pointing `_wallPointFromEvent` and pointer capture at the overlay stage is enough for the same `_onWallPointerDown/Move/Up` handlers to drive it. `_drawWallEditor` reuses `_renderLightField(canvas, rect)` (parameterised for this) so you draw against the real diffusion, plus `_drawFieldWalls` and light-position dots. Canvases marked `data-css-sized` opt out of `_sizeFieldCanvas`'s inline CSS box pinning, since the overlay canvas is laid out by CSS.

Done (and a second Escape — the first ends a run) leaves wall mode entirely and broadcasts `active: false`, so the editor's switch and the card cannot disagree about whether it is armed.

## 8d. Plan rotation

`plan_rotation` (0/90/180/270, clockwise on screen) is a **view transform**, not a rewrite of the user's
coordinates. That choice is load-bearing, and the alternative was built first and thrown away.

**Why not rewrite the config.** Rotating every coordinate once looks cheaper — no gesture path changes at
all — but it has to enumerate every orientation-bearing value, and three of them are not in the config to
enumerate. `_normalizeGlowConfig` defaults `shape: 'cone'`/`direction: 0`, so `glow: {enabled: true}` — the
commonest glow config there is — carries no `direction` key and would keep pointing screen-down. `getStubConfig`
emits no positions at all (`{}` before v1.59.0) and `_initializePositions` invents the rest inside the CARD, so a rewrite in the
editor moves nothing for lights the user never dragged. And `getStubConfig` emits `icon_rotation: 0`, so
"rotate it if present" tilts every glyph on every UI-added card. On top of that, `_normalizeGlowLength`
clamps percents at 400% and inverting a numeric `aspect_ratio` is lossy (`1.6 → 0.63 → 1.59`), both
one-way doors. Under a view transform a missed site is a transient mis-registration that vanishes at 0°;
under a rewrite the same omission permanently corrupts a hand-placed layout.

**THE SEAM is `_wallPointFromEvent`.** It returns the pointer in PLAN coordinates and a PLAN-SPACE rect
(`_planSpaceRect`, dimensions swapped on a quarter turn). Because every wall gesture already worked in
canvas percentages against `pt.rect`, that one change puts wall snapping, `_wallJointsAt`, `_hitTestWall`,
`_hitTestLightOnStage`, the light-stage drags and the whole wall delta protocol into plan space with NO
edits — and keeps px tolerances isotropic on screen. Config therefore never sees a rotated coordinate,
which is why the delta protocol's identify-by-geometry still works.

**Emission rotates at `_getGlowConfig`**, the single resolver — called once per light by
`_renderLightField`'s loop, which hands the result to `_lightProjects` and `_getFieldEmitter`, and by
`_lightProjects` itself when it is asked without one (`_anyLightProjects`' walk, the halo gate), which
reads only `enabled` — so the card's field and the wall editor's windowed copy of it cannot disagree,
and defaults the normalizer filled in are covered. (Until v1.58.0 it had four callers: the field, the
glow markup, `_updateGlow` and `_updateAllGlows`.)
`_getFieldEmitter` must NOT rotate them again. `direction` shares a sign with the plan turn: the field
turns a directional shape's local +Y (down) by `direction` in its y-down frame, which is clockwise on
screen, so direction 90 points LEFT (the config comment claiming "90=right" is wrong — measured; the
per-element glow before v1.58.0 did the same with a CSS `rotate()`). Offsets are added in screen axes
after the light is placed (`_getFieldEmitter`), not in its rotated frame, so they live in plan axes and
turn as a displacement, not an angle. The editor's pool seed leans on this: `360 - plan_rotation` is
the one `direction` that `_getGlowConfig` turns back to exactly 0 (§8, the pool / cone cliff).

**The plan image turns on the existing `.canvas::before` layer**, so the markers, canvases and controls
stacked above it stay put. 180 is a plain `rotate(180deg)`. A quarter turn needs the layer sized to the
canvas' dimensions SWAPPED, and `width: 100cqh; height: 100cqw` under `container-type: size` is the only way
to say "the other axis" in CSS without measuring in JS. Measured: the layer's rotated box covers the canvas
exactly at all four rotations, `container-type: size` does NOT confine `position: fixed` descendants (it is
not the §8c containing-block trap), and the blend group survives so projected light still tints the plan.
`container-type` is applied ONLY on quarter turns, so the unrotated path keeps exactly the layout it had.
`.wall-editor-stage` got the same two-layer treatment — its background moved from the div to a `::before` —
so one set of rules serves both surfaces and they cannot face different ways.

**Three things must know, or the feature is subtly broken.** `_hashWalls` mixes in the rotation, because a
turn changes every wall's SCREEN geometry while leaving config alone, and `_prepareOccluders` caches the
screen-space segments on that hash. The polygon store keys on those segments' content, so it follows them. `_viewAspectRatio` swaps an explicitly configured ratio, and `_applyBackgroundAspect`/`_wallEditorAspect`
swap the ratio probed from the (unrotated) image file — without that the canvas keeps its old shape while
its contents rotate into it, and percentages land sheared rather than turned. `getCardSize` reports the
turned shape so masonry reserves the right rows.

**`_planScale`** multiplies PERCENT-resolved glow sizes by the turned canvas' aspect. Percent resolves
against the canvas WIDTH, which the dashboard column fixes; turning a 2:1 plan leaves that width alone but
draws the plan twice as large, so an unscaled pool would cover half the room it used to. Measured: 120% at
0° needs 240% at 90° to light the same area. Applied at RESOLVE time so the normalizer's 400% cap cannot
clip it. Plain pixel numbers are deliberately not scaled.

**`rotateAngle` rounds AFTER the 360 wrap.** `% 360` re-introduces exactly the float error the rounding
removes (`372.34 % 360` is `12.339999999999975`), so rounding first fails the four-turn identity for 24128
of 36000 two-decimal angles. An integer test angle hides this completely — the regression test sweeps
36000 of them.

**Three leaks adversarial review found, all of the same shape: a site that reads one frame and writes the
other.** `_smoothApplyPositions` wrote raw PLAN percentages into `style.left/top` — screen percentages
everywhere else — so arrow-key nudge, undo and redo teleported every marker on a turned plan,
and because `_onPointerDown` latches `style.left` as the drag origin, the very next grab committed the
teleported value back to config. `_onWallPointerUp`'s tap-vs-draw threshold measured a PLAN-space draft
wall against the raw SCREEN rect, so each axis got the other's extent: on a quarter-turned 3:1 plan it was
3x too strict along one screen axis (discarding deliberate strokes) and 3x too lax along the other
(committing jitter as walls). The test for it asserts the property that matters — the threshold is
ISOTROPIC on screen, 5px horizontal == 5px vertical — not an absolute pixel count. And `_viewAspectRatio`
returns null when the shape comes from `canvas_height` alone, so the box never turned and coordinates
sheared into it. The fix of the day, `_applyRotatedBoxFallback`, turned it from the WRAPPER's width
(reading the canvas' own width would be circular — it is what it was about to change), guarded on
`_viewAspectRatio()` being null, a guard whose first version was missing and squashed a configured 3:1
plan to 77x13. It is gone since v1.20.1, for the reason in the next two paragraphs; what is left is
`_warnIfRotatedWithoutRatio`.

**The turned box comes from the plan's own ratio, and nothing else.** Two sources supply it and both
already swap: the plan image's intrinsic size (`_applyBackgroundAspect`, applied inline after the async
probe) and an explicit `aspect_ratio` (`_viewAspectRatio`, applied by the stylesheet). With neither, a
quarter turn has no shape to turn, and `_warnIfRotatedWithoutRatio` says so once rather than guessing.

Synthesising a box from `canvas_height` was built and then removed, and the reason is worth keeping.
That ratio is width-derived, so it could not be computed once — it needed a wrapper `ResizeObserver` to
survive HA's detached first render and later column resizes. That observer then fired after the image
probe resolved and **overwrote the perfectly good ratio the plan had already supplied**, rendering a 26:9
plan as 3:4 (`450 / 600`, i.e. `canvas_height / width`). The guard only knew about explicit `aspect_ratio`,
not about the image. An image ratio is width-independent, so once it is the only source the whole observer
disappears and resizes cannot stale it. Guessing a shape was strictly worse than asking for one.

The undo stacks stay valid across a rotation precisely because nothing they snapshot changes.

`.harness/load-card.js` loads the card class under node (stubbed DOM), which is what makes
`.harness/rot-math.test.js` a real unit test of the shipped primitives rather than a copy of the maths.

## 8e. Wall appearance (Appearance -> Wall Color)

`light_field.wall_color` and `wall_width` existed and were consumed by `_drawFieldWalls` long
before anything could set them; the editor row is the whole feature. It lives under **Appearance**
but writes `config.light_field.*`, and that split is deliberate: the section is a UI grouping, not
a config namespace -- `cfgThemeMode` already sits there writing the top-level `config.theme_mode`.

**Routing it through `config.theme` would look right and do nothing.** `_normalizeThemeConfig`
copies only the eleven names in its `colorKeys` whitelist and silently drops everything else, so
the control would persist to YAML, survive the editor round trip, and change no pixel, with no
error anywhere.

**The draw site assigns the fallback FIRST and lets the user's colour overwrite it.** Canvas
IGNORES an invalid `strokeStyle` rather than throwing, so the old `lf.wall_color || fallback`
order left whatever the context already had -- `#000000` on a fresh one -- and a single typo in
the colour field turned every wall black (measured: `ctx.strokeStyle = 'not-a-color'` leaves
`#000000`). Reversing the order makes the browser's own parser the validator and degrades a bad
value to the default. That is also why `wall_color` is deliberately NOT validated in the
normalizer: every CSS colour is legal, including the `rgba()` forms the defaults themselves use,
and `_parseColorToRGB` accepts neither those nor named colours.

`_bindColorField(textId, pickerId, store)` is the shared picker/text pair, extracted from
`_bindThemeColor` (which now delegates) so the 400ms debounce and the six-hex regex exist once.
The picker syncs back from the text field ONLY for a six-digit hex, because `input[type=color]`
silently coerces `rgba(...)`, `#fff` and named colours to `#000000` with no event -- it would
report the stored colour as black.

`_setLightFieldKey` is the promoted form of the `lfSet` closure: two binding blocks ~600 lines
apart now write light_field keys, and a `const` declared at the bottom of
`_attachEditorListeners` is only reachable from below it. (An earlier draft of this note claimed
a temporal-dead-zone `ReferenceError` -- that was wrong, and adversarial review caught it: the
Appearance bindings call it from inside deferred callbacks that run on an event, long after the
const initializes. The reason is reach, not a dead zone.) It rescues the `light_field: true`
shorthand -- clobbering it with `{}` would turn projection off for every unconfigured light the first
time any Diffusion control is touched -- and unlike `_setThemeKey` it does NOT treat `false` as a
delete: a stored false is a value, not an absence. Until v1.58.0 that false selected the classic
renderer and the Renderer select wrote it; no control writes `enabled` now, and a hand-written
`enabled: false` only means "do not force projection on" (`_lightProjects`).

**The YAML gate had to widen** (history: the export it describes, `_generateYAML`, was deleted in
v1.60.0, §0). It emitted the `light_field` block only when `enabled` was true, so a card that left
projection to `glow.enabled` (then: a classic-renderer card) lost its wall colour from its own YAML --
and walls are drawn there too, both while placing them and under `show_walls: 'always'`. It was
widened to emit when any key differed from its default, with `enabled: true` written only when true:
emitting it unconditionally would have turned projection on for every light without an authored
`enabled` the moment the user pasted their YAML back. The rule still applies to anything that writes
`light_field` for the user: never write `enabled: false` or `enabled: true` the user did not author.

The gold selection stroke and the white/blue endpoint handles stay hardcoded. They are editor
chrome that says which wall is selected and where the grab points are; a user who set them to
white could not undo it while looking at the problem, because `showModal()` has made the form
inert behind the overlay.

**`.harness/css-backticks.test.js` was vacuous for its entire life**, and got rewritten twice
before it worked. Version one sliced from the first `<style>` to the first `</style>` -- three
lines whose only content is `${this._styles()}` -- so it never examined one byte of CSS and
passed unconditionally, including on the four occasions the bug it guards against actually
shipped. Version two hand-rolled a scanner and was better but still wrong three ways: it did not
know about `_themeTokens()` (a THIRD CSS producer, whose literals are palette fragments in an
object rather than one fenced return), its brace counting ran over raw text so a stray `{` in a
CSS comment would fabricate a failure, and it read a backtick inside a JS string within `${...}`
as a nested template.

Version three stops parsing. It asks the ENGINE whether the file is valid (`vm.Script`, naming
the line and the likely cause), then asks the CLASSES whether their CSS came out whole -- loading
them through `load-card.js` and asserting each producer still emits its sentinels and a length
near its real size. The second half is what a syntax check cannot do, and covers any CSS producer
added later. Two details are load-bearing and both were found by testing the test: the sentinels
come from the END of each stylesheet, because a stray backtick truncates everything AFTER it and
the first rule proves nothing; and they must not be substrings of other rules -- deleting the
whole `.wall-editor-viewport` block still passed while `.wall-editor-viewport.panning` survived
to contain it. `minLen` is a floor near the real size for the same reason: 20000 against 61000
chars waves through a 40000-char amputation. Verified against both failure modes -- a stray
backtick, and a truncation that `node --check` passes.

## 8i. The entity list is a responsive grid

`.entity-list` is `grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr))`. That
one line is the whole feature: the browser fits as many tracks as the section body can hold and
shares the remainder, so the column count follows the editor's width with no JS, no breakpoints and
no ResizeObserver. Measured 1 / 1 / 1 / 1 / 2 / 3 / 4 columns across dialog widths 380 to 1990, and
in HA's own narrow edit-card column it resolves to a single track -- byte-for-byte the old layout.

**`min(280px, 100%)`, never a bare `280px`.** The floor in `minmax()` is a HARD minimum, so in a
container narrower than the floor the track overflows it rather than shrinking. Measured before
clamping: a 212px list laid out a 240px card that stuck out the side. HA's edit dialog reaches that
width on a phone.

**280 is measured, not chosen.** A row is an icon, a name, an entity_id and two buttons, about 110px
of which is chrome. At a 240px floor a 1500px dialog packed four 253px columns and clipped 10 of 12
entity_ids and 3 of 12 names. At 280 nothing clipped at any width from 560px up, while still giving
2/3/4 columns. Floors above 280 bought no extra legibility, only fewer columns. Below ~317px of list
width everything truncates whatever the layout does, which is the single-column behaviour that was
always there.

**`.entity-item.expanded { grid-column: 1 / -1; }` is what makes it usable.** The overrides panel is
a stack of label+control rows that is unreadable in a 280px cell, so the open card takes the whole
row. This can never fight a second spanning row because only ONE entity is ever expanded --
`_expandedEntity` is a single value and `toggleExpand` clears the class from every other item.

Nothing in the markup or the JS changed. The names and ids already carried
`min-width: 0` + `text-overflow: ellipsis`, which is why narrow cells degrade instead of overflowing,
and nothing measures entity-item geometry, so there was no layout code to keep in step.

## 8h. The editor markup is one template literal, so structure needs a test

An unclosed `<div>` in the editor template does not throw. The HTML parser
silently ADOPTS everything after it as a child, and the result still looks
almost right -- slightly indented sections, every id still resolving.

That shipped. A `.sublabel` inside the Light Projection section (the "a plain
number is CSS pixels" note) was never closed, so `section-glow-walls`,
`section-interaction` and `section-custom-css` became CHILDREN of
`section-glow` and could only be opened while Light Projection was expanded.
Verified in the DOM: all three reported `parentElement.id === 'section-glow'`.
Upstream's markup is balanced (depth 0); this was introduced when the two glow
sections were restructured into one "Light Projection" block, and survived from
v1.19.0 to v1.31.0 because nothing checked structure.

Indentation actively hid it: the closing tags were indented as if they closed
the `.input-row` and the `.two-col`, and they did -- it was the sublabel one
level deeper that stayed open, so every subsequent tag was one level too deep
and the final `</div>` closed `.section-body` instead of `.section`.

`.harness/editor-structure.test.js` walks each `id="section-*"` to the next and
asserts each region's div depth returns to 0, naming the section and the depth
when it does not. Verified by re-opening the bug: it reports
`section-glow (line 13689) ends at depth 1`. Balance is the right assertion
because the failure is structural rather than textual, and it needs no DOM.

## 8f. Teardown must be reversible (first paint after a move)

**Reported: "the walls and light projections do not load until you interact with the map or an
entity."** They were right, and the cause is a teardown/rebuild asymmetry rather than anything in
the renderer.

HA moves cards between DOM parents during layout -- masonry reflow, a view rebuild, sections -- and
every move is a `disconnectedCallback` followed by a `connectedCallback`. Teardown destroyed three
things that only `_renderAll` ever created: it disconnected AND NULLED `_canvasObserver`, it called
`_clearLightFieldSchedule()`, and it ZEROED the light-field and wall-editor backing stores. The
listener re-binds in `connectedCallback` already mirrored teardown; these three did not. After one
move the card had no observer, no pending draw and a 0x0 canvas, so nothing repainted until some
unrelated `updateLights()` ran -- which is exactly "until you interact".

Measured in `.harness/first-paint.html` (`abRemount`), with the fix stubbed out at instance level as
a control: before the move 1120x700, energy 7665602, 5672 wall pixels; 1.8s after the move, touching
nothing, 0x0 / energy 0 / no walls, `_canvasObserver` null and both schedule handles null while
`_fieldCanvasNeeded` was still true and the plan box a healthy 560x350. One `updateLights()` restored
it completely. With the fix: 1120x700, energy 7665748, 5672 wall pixels, no interaction.

**The 0x0 is OUR teardown, not the browser.** `disconnectedCallback` sets `width`/`height` to 0 on
both canvases deliberately, because iOS Safari accounts canvas memory globally across a dashboard and
HA recreates the editor preview card on every keystroke. The canvas ELEMENT is identical across the
move. Nothing un-zeroes a backing store except a draw, which is why a watcher alone is not the fix.

`_installCanvasObserver()` is the extracted owner of the observer, called from `_renderAll` and from
`connectedCallback`, and idempotent BY IDENTITY via `_canvasObserverTarget` -- which must only ever be
cleared alongside the observer itself, or install sees "same target, already observing" and declines
to rebuild, silently restoring the bug. `.harness/first-paint.html`'s `observerTally` asserts the live
count is exactly 1 after a connect, after five extra connects, after three renders and after three
moves: never 0 (the bug), never 2+ (a leak).

**Both halves are load-bearing, and the reason is narrower than it first looks.** Measured in a
FOREGROUND tab: a fresh `observe()` DOES deliver an initial notification, so the reinstall alone
would eventually repaint -- but it arrives through the callback's leading/trailing debounce and
`_glowResizeLast` survives the move, so a reconnect within 250ms defers the repaint by 150ms; and
with no `ResizeObserver` there is no observer at all. What fires nothing, both measured: re-observing
the SAME element at the SAME size (1 -> 1), and a same-size DOM move with an existing observer.

**The observer's first notification does not repeat the repaint.** Two full repaints come right
before a fresh observer's first delivery: the connect's `_repaintCanvasLayers`, and an attached
`_renderAll`'s `updateLights`. Each calls `_noteCanvasRepaint`, which records the canvas element, the
field element, the canvas box and the number of the last field draw. In `_repaintCanvasLayers` it is
the first statement, so its rect read takes the attach layout that `_placeFloatingControls` used to
force: no extra layout (7 repaints at 6x: 477-488 ms, against 518-534 ms before). After `updateLights`
the layout is already clean: 0-0.1 ms at 1x.

`_renderLightField` numbers every draw of the card's OWN field (`_fieldDrawSeq`; never the full-size
editor's canvas, which passes a `view`) and records the box it sized and drew it for
(`_fieldDrawn = {w, h, seq}`), measured as `_planRect` measures it. The callback consumes the note
first (`_takeCanvasRepaint`). It skips `_requestLightFieldDraw` only when all of these hold (until
v1.58.0 it skipped `_updateAllGlows` with it):

- the field has been drawn since the note (a newer `seq`). The rAF that draws runs before
  ResizeObserver delivery in the same rendering update;
- that draw was for the very box the note saw;
- the notification is for that box too.

So the backing store is known to hold a draw for the box being reported. A box that changes and
changes back within one frame (A at the note, B when the frame's draw runs, A again at delivery) takes
the full pass and is redrawn at A, exactly as before.

**Walls in a `wall_color` still get one more field draw.** When `light_field.wall_color` is set and
the walls are drawn (`show_walls: 'always'`, or wall mode), a skipped notification still calls
`_requestLightFieldDraw()`. The canvas resolves that colour against its own
element, so a CSS system colour (`CanvasText`, ...) follows the element's `color-scheme`. A fresh
canvas, which every mount, attached `_renderAll` and attached setConfig makes, is first drawn before
the style pass that gives it its computed scheme, so under a dark scheme that draw strokes the walls in
the LIGHT scheme's colour. The repeat draw the skip drops ran after that style pass and put them right.
Without the extra draw, a page set to `color-scheme: dark` with `wall_color: CanvasText` kept 99,896 px
of wall in the light-scheme colour (a ~60-light plan, software canvas) after each of those three paths,
until the next field draw for any reason, which on a quiet wall tablet can be hours. With it: 0 px. The
test is on the config, not on the colour, so a literal `wall_color` (`#ff0000`) gets the draw too; the
field's draw key includes the resolved wall colour (§8), so that draw paints only when the colour
changed. A config without `wall_color` (the default grey is a literal) keeps the whole saving.

It still runs `_syncRooms` and `_placeFloatingControls`. The skipped draw was a second full field
draw per load, move and attached re-render. On a config without `wall_color`, field draws went from 2
to 1 at load, from 6 to 3 over three moves, and from 6 to 3 over three setConfigs. Over six move,
resize and setConfig cases the field pixels hash identically to before.

Anything else takes the full pass: no note, a replaced element, a draw that has not run yet, or one
made for another box. The dedupe cannot stand in for the repaint: without `_repaintCanvasLayers` there
is no note, so the notification takes the debounced full pass exactly as described above.
`abRemount` still proves the delta, and `observerTally` is still 1/1/1/1.

**A card that projects no light is deduped too whenever the field canvas exists for its walls**
(`light_field.show_walls: 'always'`, or wall mode): the note needs only a field element, and the
walls-only draw is numbered like any other, so the skip drops a walls-only redraw of a box already
drawn. With no canvas there is no note, every notification takes the full pass, and its
`_requestLightFieldDraw` returns at once. (Until v1.58.0 this paragraph was about the per-element
glows: the skip also dropped a repeat `_updateAllGlows`, which reordered declarations in each
`.light-glow`'s `style.cssText` without changing a value.)

A skipped notification is not a leading edge either: `_glowResizeLast` is left alone, so a real resize
in the next 250 ms paints at once rather than on the 150 ms trailing timer. Resizing 5-10 frames after
a move now repaints in 21-28 ms with 2 draws, against 158-159 ms and 3 draws before.

**Measure this in a foreground tab.** A background tab runs no rendering steps, so ResizeObserver
never delivers and rAF never fires; an earlier pass measured zero callbacks for everything and drew
the opposite conclusion. It is also why `_requestLightFieldDraw`'s 250ms `setTimeout` backstop beside
the rAF is not redundant.

Template subscriptions had the identical shape -- `_unsubscribeTemplates()` in teardown with
`_subscribeTemplates` only in `_renderAll` -- so a move froze every `type: template` canvas element at
its last value, permanently. Rebuilt on connect, gated on the card actually having template elements.
The default selection's `render_template` subscription (§4b) was built to the same rule from the
start: `_dsOnDisconnect` drops it with its timers and listeners, `_dsOnConnect` rebuilds them, and the
last result survives the detach so a re-attach applies it inside the attach task.

`disconnectedCallback` also zeroes the field's two off-screen canvases through
`_releaseFieldBuffers()` (the scratch a partial repaint composes on, and the `render_scale` buffer,
which also goes at the first in-card draw after the option is turned off), and drops every polygon the
card solved with the last draw's fills (`_dropFieldPolys()`, `_fieldPrev = null`). A reconnect
therefore re-solves its lights, as it always did. The incremental painter compares against what it
last painted, so `_sizeFieldCanvas` bumps `_fieldGen` on every size assignment, including the 0x0 to
real size a reconnect's first draw makes: that draw is always a full repaint.

**The scratch canvas is a second backing store the size of the field** (~10 MB at the 2.6 Mpx cap).
The first partial repaint creates it (`_fieldScratchCanvas`), and it goes:

- `FIELD_SCRATCH_IDLE_MS` (30 s) after the last partial repaint while the page can be seen;
- at once when the page hides (the hidden branch of `visibilitychange`), its timer with it;
- at teardown (`_releaseFieldBuffers`);
- before the field's backing store changes size: `_sizeFieldCanvas` releases it BEFORE assigning the
  new width and height, so the old scratch and the new field never coexist (the editor's own canvas
  does not touch it);
- when a draw throws (since v1.60.0): `_requestLightFieldDraw`'s catch calls `_releaseFieldScratch()`
  first, because zeroing a canvas resets its context.

`FIELD_SCRATCH_HIDDEN_MS` (2 s) stays as a guard only: `_armFieldScratchRelease` uses it if its check
ever finds the page hidden. No partial repaint runs while the page is hidden (§8) and the hide drops
the scratch and its timer, so the check can meet a hidden page only if the page hid without that
handler running; in a conforming browser it is unreachable. It is kept because removing it would
save nothing.

One timer (`_armFieldScratchRelease`) re-arms itself for what is left, so a partial repaint costs a
clock read, not a clearTimeout/setTimeout pair. At 2 s a wall tablet whose updates arrive further
apart re-allocated it on every update. Keeping it changes no pixel: `_paintFieldRegion` clears the
rectangle, redraws everything meeting it and copies only it. Because it is kept, nothing may leave
state on its context: the clipped fills run inside `try { ... } finally { sctx.restore(); }`, so a
throw in the clip's set-up, or in a fill before that fill's own `save()`, cannot leave the save and
the clip behind for the next repaint's clear and wall strokes. The error still propagates. The one
`restore()` does NOT cover a throw inside `_fillFieldPolygon` after its own `save()`
(`_fieldGradient`, `_fieldPolyMeta`, the path): it pops the fill's save, and the region's clip stays
on the scratch. That draw latches `_fieldFailed` (markers only, no projected light, walls still drawn
where they need a canvas, until a `setConfig` clears it, §8). Up to v1.59.0 the clip then waited for
the scratch's next ordinary release and could reach a later partial repaint if the field's backing
store was exactly 300x150 and the recovering `setConfig` came within 30 s on a visible page (shown in
node models; no such throw seen in use). Since v1.60.0 the catch releases the scratch, so the clip
dies with the draw that left it.

A card on a HIDDEN page is not held (below), so it keeps drawing, but never partially: every hidden
draw that changes something repaints in full, exactly as v1.56.3 did (§8), so nothing allocates the
scratch while the page is hidden, however far apart the updates come. A partial repaint there would
re-create the field-sized scratch the hide had just dropped, for a page nobody can see, on every
update more than 2 s after the last. The first draw after the page shows again is full too, so the
scratch comes back only with a partial repaint on a visible page.

**Nothing is redrawn for a card that is off the page.** HA keeps assigning hass to a card it has
REMOVED: hui-card's visibility conditions and screen-size rules detach the element and keep feeding
it, and each relevant assignment ran the whole `updateLights` pipeline for nobody (15 updates cost
248.7 ms at 6x). `_holdHassWhileUnseen`, the first statement of `set hass`, returns early while the
card is detached. It never holds the first hass, which builds the DOM.

- `_hass` still becomes the newest object, so anything that does run, a service call or a setConfig
  render included, sees current state.
- `_hassShown` keeps the last hass the DOM shows.
- `_releaseHeldHass` replays everything held as ONE `set hass`, diffed from `_hassShown` to the
  newest, from `connectedCallback` just before `_repaintCanvasLayers`, so the repaint draws the same
  state the markers show.
- An assignment that arrives first restores `_hassShown`, so it becomes that one update.

A card in a HIDDEN tab is still on the page and is not held: it applies every update, and its field
draws through the 250 ms backstop, as it always did, so a screenshot tool or probe that reads a
background page sees current state. Measured on the hold's first version at 1x: 15 detached updates
ran 0 `updateLights` (15 before); the reattach ran 1 `updateLights` and 1 field draw (2 before). A
setConfig while held renders from the newest hass, so the release then repeats one idempotent
`updateLights`. While held the card keeps two hass objects alive.

Two node tests pin this section against the shipped file (`node .harness/<name>.test.js`):
`offpage-lifecycle.test.js` (the hold, a hidden tab not held, the per-card room geometry and polygon
store and their bounds, and every level `_dropFieldPolys` empties) and `field-scratch.test.js` (the
scratch's 30 s limit and the 2 s guard, the hide, teardown and resize releases, the clipped fills of
`_paintFieldRegion`; K8, a fill that throws before its own `save()` leaves no save or clip on the
kept scratch and the error still propagates; K9, on the real pipeline and a synthetic 12-light
plan, no partial repaint and no scratch while the page is hidden, each hidden draw op for op a
fresh card's full repaint, and a full first draw after it shows).

## 8g. The grid is editor chrome

`.grid` is the snap lattice for placing lights, and on a finished dashboard it is graph paper printed
over the user's floor plan. It is now shown only while the card is the editor's live preview.

"The editor" means exactly `_isInsideEditorPreview()` -- the card already has ONE definition of that
and every editor-session broadcast is gated on it, so a second, differently-spelled predicate is the
thing to avoid. Deliberately NOT `_editPositionsMode` / `_wallEditMode`: both are strict subsets (each
is only ever set under that same guard) and they are modes WITHIN the editor, so gating on them would
make the dots appear only after you start dragging.

The gate is a CLASS applied imperatively (`_syncGridVisibility`, toggling `.show-grid` on `#canvas`),
never a markup decision, because `_renderAll` legitimately runs DETACHED -- HA sets config and hass
before appending -- and the ancestor walk then answers false whether or not the card is headed for the
preview. Verified: the detached markup contains `.grid` while the walk says false. It is re-applied
from `_renderAll` (beside `_applyEditorHighlight`, same shape) and from `connectedCallback` (last,
after the hello handshake, so the class is decided once from the final mode).

Nothing flashes in either direction: `connectedCallback` fires synchronously inside the `appendChild`
that connects the card, before its first paint, and `_renderAll` is synchronous. Measured in the same
task as the connect: `none` under a plain parent, `block` under `hui-card-preview` and
`hui-dialog-edit-card` including one shadow root deep, and `block` -> `none` when re-parented out.

Snapping is unaffected -- `_snapToGrid` and the wall-editor stage snap compute from `this._gridSize`
arithmetically and never read the DOM. `theme.grid_color` still validates and round-trips; it now only
affects the editor preview.

## 8a. Label legibility over the field

`.light-label` paints in TWO layers: `background-color: var(--label-ground)` (opaque) with `background-image: linear-gradient(var(--label-bg), var(--label-bg))` on top. `background-image` paints above `background-color`, so the theme's tint survives while the label is guaranteed opaque.

This exists because `--label-bg` is structurally translucent in the default `theme_mode: auto`: `--label-bg` → `--surface-elevated` → `color-mix(in srgb, var(--surface-primary) 87%, var(--text-primary))`, and `--surface-primary` is `var(--ha-card-background, ...)`. color-mix's result alpha is the weighted mean of its operands', so a glass theme with `--ha-card-background: rgba(255,255,255,0.08)` yields `0.87*0.08 + 0.13 = 0.1996` — a 20%-opaque label that the projected light reads straight through. `theme.glass: true` does the same thing deliberately (`--label-bg: color-mix(... 70%, transparent)`).

**Dimming never goes on `.light` itself.** Group `opacity` (and `filter`) on the marker composites its ENTIRE subtree, label included, so an opaque label background is powerless against it — an off light at `opacity: 0.55` renders its solid label at 55% and a neighbouring lamp's projected light shows straight through the name. The off / selected-off / unavailable / has-selection states therefore set `--light-dim` and `--light-desat` tokens, consumed by `.light::before`, `::after`, `.light-halo` and `.light-icon` (and `.light-glow`, until v1.58.0) — never by `.light-label` or `.light-status-badge`.

`filter` is deliberately NOT applied to the icon by that shared rule: `.light > .light-icon` (two classes) would outrank the icon's own one-class `.light-icon-mdi` drop-shadow (standard mode; the icon modes' rules carry three classes, set `filter: none` and outline with a stroke) and wipe it, so icons dim by opacity only and `has-selection` sets a `--light-dim` as well as a `--light-desat` to compensate.

Icon glyphs in icon-only / minimal-ui are tinted `var(--light-color)`, i.e. the light's own colour, so they sit at zero contrast in the middle of that light's own pool. An SVG STROKE gives them a tight dark outline (since v1.57.0). `stroke` (`rgba(0,0,0,0.9)`; `0.55` on a minimal-ui glyph that is not lit), `stroke-width: 10%`, `stroke-linejoin: round` and `paint-order: stroke fill` are set on the `ha-icon` host and INHERIT through its shadow root to the glyph's path; `paint-order` paints the fill over the inner half of the stroke. The width is a PERCENTAGE because SVG resolves it against the glyph's own viewBox: 2.4 units in a 24-unit MDI box (~1.6px of outline at the default 32px icon, scaling with `--icon-scale`), and the same proportion for an iconset drawn in a 512-unit box, where a fixed `2.4px` was a hairline. It replaced stacked `drop-shadow`s (in icon-only and on a lit minimal-ui glyph, two zero-offset ones plus a soft 1px drop; on an unlit minimal-ui glyph, a soft drop and a 2px halo), and each drop-shadow is an offscreen layer plus a blur per icon in every raster of the tiles it sits in -- the largest GPU-process cost of a selection on a ~60-light plan (GPU tile raster per tap ~90-165ms -> ~20ms at 1x).

It is a declared look change, and not only at the edge. The soft dark halo the shadows drew round each glyph is now a crisp line with nothing beyond it. On an UNLIT glyph the fill is translucent, so the stroke's inner half shows through it as a faint dark band just inside every edge; that band is kept on purpose (an opaque fill for unlit glyphs was the alternative, and was declined). And thin-line glyphs change most: a gap narrower than the stroke closes up dark, and on an unlit outline-style glyph each line reads as a darker, double-edged one. Literal colours, never `var()`-resolved, as with the shadows before them (iOS clipped and cached those).

**In the icon modes the selection ring does not animate** (since v1.57.0). `.light.icon-only::before, .light.minimal-ui::before { transition: none; }`. There the `::before` ring IS the selection, and its `border-width` / `background-color` transition ran on the main thread for 200ms at every selection change -- a layout property and a repaint every frame, re-rastering the icons around the marker (a trace lists the four `border-*-width` transitions as `compositeFailed`). Measured at 1x, one deselect: `minimal_ui` 16-17 main frames, 28-30 paints and 13-14 tile rasters with it, 7-8 / 4 / 3 without; `icon_only_mode` 10-12 paints -> 4 and 14 tile rasters -> 2 (75ms -> 23-26ms of GPU raster), a reselect 13-15 tile rasters -> 3 (150-180ms -> ~30ms). An opacity keyframe on the selected ring was tried as the compositor-friendly version and still ran on the main thread (15 frames, 10 layouts per reselect), so the ring now arrives and leaves in one frame; the settled frame is byte-identical. The same goes for the one other change that list carried in these modes: a selected marker's tint stepping between its on and off shades (8% vs 10-12% accent) when the light switches. `inset` never changes anywhere (the room-pending ring is an `outline`). Standard mode keeps its `background-color` fade, which there is the light's own colour, not the selection, and its ring is a box-shadow that never transitioned.

**A per-entity off colour has to beat the off-icon default, and only that.** The two icon modes
hardcode a legible neutral for an off glyph -- `rgba(255,255,255,0.6)` for icon-only, `0.55` for
minimal-ui -- and those rules carry three classes, so they beat the two-class
`.light.icon-only .light-icon-mdi { color: var(--light-color, ...) }` that the ON state uses. Reported
as "the color off parameter is not applied to the icons", and measured: with
`color_overrides: {light.x: {state_off: '#ff0000'}}` the marker's `--light-color` was `#ff0000` while
the glyph computed `rgba(255,255,255,0.6)`. The ON half worked, so the two states disagreed.

**It must NOT simply point those rules at `--light-color`.** `_resolveEntityColor` also answers with
`switch_off_color` / `binary_sensor_off_color` for the relevant domains, and `switch_off_color`
DEFAULTS to `#3a3a3a` -- so keying the glyph off the resolved colour would turn every off switch icon
near-black on a dark plan, for every user who never set one. That default is most of why the neutral
is hardcoded in the first place. `_explicitOffColor` is therefore deliberately narrower than the
resolver: a `color_overrides` entry only, and never the string shorthand, which is an ON colour. The
`has-off-color` class it drives is what lets the override win without the default winning too.
Verified: with no override the three modes still compute 0.92 / 0.6 / 0.55 white exactly as before.

Standard mode is unchanged and correct: the disc carries the colour there and the glyph stays white in
BOTH states, so it is symmetric rather than broken.

`_rerenderLightsForDisplayMode` was also missing `minimal_ui` from its icon-mode test entirely, so it
stripped `--light-color` off every minimal-ui light whenever the display mode was re-applied. Same
omission, fixed alongside. (Nothing called that method, and v1.60.0 deleted it; a display-mode change
goes through setConfig and `_renderAll`.)

`--label-ground` is `var(--card-background-color, #141414)` in auto (the opaque sibling token glass themes leave alone) and a fixed hex in the dark/light palettes. Setting `theme.label_background` explicitly emits `--label-ground: transparent`, so a user who deliberately picks a translucent label still gets one.

## 8b. Background image sizing

`_normalizeBackgroundImage` gained `fit`, `rendering` and `auto_aspect`. Default `background-size` is now `contain` (was `cover`, which cropped every plan). With `auto_aspect` (default on) `_applyBackgroundAspect()` measures the image via a static `_imageSizeCache` shared across cards and sets `aspect-ratio` + `height:auto` **inline on `#canvas`** — not through `_renderAll`, so a late image load does not wipe the DOM and any in-flight gesture. It stands down only when the user sets `aspect_ratio` or `auto_aspect: false`. `canvas_height` deliberately does NOT veto it — `getStubConfig` used to stamp `canvas_height: 450` into every UI-added card, so treating it as a veto meant the fix never engaged for the commonest setup, and those users got letterbox bars from the new `contain` default instead of the old crop. `canvas_height` is now the fallback for "no image / probe failed / probe in flight", and `getStubConfig` no longer emits it.

Two hardening notes on the sweep: the angular step is floored at `PI/256` and the emitter frame clamped to 20000px, because `glow.width` is only validated as finite-and-positive and a value like 1e17 drove `2*acos(1 - 0.75/rPx)` to underflow to exactly 0 — an endless loop that hung the browser. And `_parseColorToRGB` now returns null instead of `{r:NaN,...}` for a 6-character non-hex string, which used to reach `addColorStop` as `rgba(NaN,...)` and throw. `_fieldFailed` (and, since v1.60.0, `_wallsFailed`) un-latches on `setConfig`, which re-renders, so a config change retries the field. (Until v1.58.0 that re-render was also what let the per-element glow the failed field had displaced resume; since then there is no other renderer, and a failed field shows markers, plus walls where they need a canvas, until the next setConfig, §8.)

---

## 9. Key Rendering Flow

```
setConfig(config)
  ├─ config = unpackEntities(config)  (first statement: grouped entries -> legacy maps, §0)
  ├─ _dsConfigure(prev values)  (returns at once without default_selection, §4b)
  └─ if hass already set: _renderAll()

Editor setConfig(config)
  ├─ this._config = clone(unpackEntities(config, extras, unnamed)),
  │    this._entityExtras = extras, this._unnamedEntries = unnamed  (both paths)
  └─ unless _configFromEditor (HA's echo of our own emit): _render()

Editor _fireConfigChanged()
  └─ clone, strip edit flags, clean effect_presets
       -> packEntities(flat, _entityExtras, _unnamedEntries) -> 'config-changed'

set hass(hass)
  ├─ _holdHassWhileUnseen(): card detached (never the first call)
  │    -> _hass = newest, _hassShown = last hass the DOM shows, return
  ├─ if this._ds: _dsOnHass()  (user / registry identities only, §4b)
  ├─ first time: _renderAll()
  ├─ otherwise + relevant change (diffed from _hassShown if one was held): updateLights()
  └─ otherwise: _refreshEntityIcons() while !_iconsSettled

connectedCallback (before _repaintCanvasLayers)
  ├─ _releaseHeldHass(): ONE set hass, from _hassShown to the newest
  └─ if this._ds: _dsOnConnect()  (an open applies here, synchronously, when it can, §4b)

_renderAll()
  ├─ _cancelActiveInteractions()
  ├─ _getControlContext()
  ├─ shadowRoot.innerHTML = template
  ├─ Cache _els.*
  ├─ _attachEventListeners()
  ├─ _updateControlValues() (initial)
  ├─ updateLights()
  ├─ _noteCanvasRepaint() (attached only: the observer's first notification may skip the field draw)
  ├─ _refreshEntityIcons()
  ├─ _updateSeparatorVisibility() (rAF)
  ├─ _subscribeTemplates() (with generation guard)
  └─ if this._ds: _dsKick()  (a default selection held back by a mode or a missing DOM, §4b)

updateLights()
  ├─ Per .light whose state object or selected flag changed (_markerPaint):
  │    color, on/off, selected, unavailable + badge
  ├─ _syncRooms()  (room class sweeps skipped while their key is unchanged)
  ├─ _getControlContext() + _updateControlValues()
  ├─ .visible on the panels (dropping it from the floating one opens the fit window, _cfFitUntil)
  ├─ _refreshColorPresets()
  ├─ _placeFloatingControls()  (fits while .visible, or until the hiding fade's window ends)
  ├─ _refreshEntityIcons()  (only while !_iconsSettled)
  ├─ _updateCanvasElements()
  ├─ _requestLightFieldDraw()  (rAF-coalesced; returns unless _fieldCanvasNeeded)
  └─ _repositionLabels()  (returns before measuring when no label shows)
```

---

## 10. Class-level constants

- `SpatialLightColorCard.RGB_COLOR_MODES` — `Set` of color modes that mean "user picked an RGB color" (`hs`, `rgb`, `xy`, `rgbw`, `rgbww`).
- `SpatialLightColorCard.COLOR_TOLERANCE = 30` — sRGB Euclidean distance for live-color dedup and active-preset matching.
- `SpatialLightColorCard.TEMP_TOLERANCE = 100` — Kelvin tolerance for temperature dedup and matching.
- `SpatialLightColorCard.FIELD_PARTIAL_MAX = 32` — partial repaints of the light field in a row before the next painting draw repaints in full (§8).
- `SpatialLightColorCard.FIELD_SCRATCH_IDLE_MS = 30000` / `FIELD_SCRATCH_HIDDEN_MS = 2000` — how long the partial painter's scratch canvas may sit unused while the page can be seen; the hidden limit is a guard only, since no partial repaint runs while the page is hidden (§8f).
- `SpatialLightColorCard.DEFAULT_SELECTION_IDLE_MIN = 5` / `DEFAULT_SELECTION_IDLE_MAX = 86400` — the clamp for a positive `default_selection_idle`, in seconds; the minimum is a static so a harness can lower it (§4b).
- `SpatialLightColorCard.DEFAULT_SELECTION_REOPEN_MS = 10000` — a detach at least this long ends in an "open" that re-applies `default_selection` even with no navigation; a re-attach on a changed page address is an open at any length, and any other is HA moving the card (§4b).
- `SpatialLightColorCard.KIOSK_WAKE_MIN_MS = 1000` — the shortest Kiosk Satellite sleep (screensaver or screen off, as this card saw it) whose wake counts as an open (§4b).
- `SpatialLightColorCard.KIOSK_PROBE_TIMEOUT_MS = 2000` — how long a template using kiosk variables waits for `window.kioskSatellite.getDeviceInfo()` before rendering without them; `static _kioskProbe` is that one lookup, shared by every card on the page (§4b).
- `SpatialLightColorCard.ENTITY_SETTING_KEYS` — the eleven `[short key, legacy map]` pairs a light's `entities:` entry can carry, in the order the editor writes them; read by `unpackEntities` and `packEntities` (§0). Must name the same maps as the editor's `ENTITY_KEYED_OVERRIDES` (§8c-i).

---

## 11. The README demo (`docs/demo_maxi.gif` / `.mp4`)

**Recorded, not screen-captured, and the card in it is real.** `.harness/demo.html` mounts the
shipped card on the owner's own config, plan and areas (`rooms-data.js`, `rooms-plan.png` -- which is
why the whole demo kit stays LOCAL, like `rooms.html`); only hass is faked, an in-page light model that
answers `light.turn_on/off` ~110 ms later with a fresh frozen object. `ha-icon` draws real MDI paths
from `demo-icons.json` (with `minimal_ui` the markers ARE the icons, so an empty stub leaves a plan with
no lights). `demo-record.mjs` drives headless Chrome over raw CDP with TRUSTED input -- a finger
(`Input.dispatchTouchEvent`, which arrives as `pointerType: 'touch'` with no emulation switched on, so
no `(pointer: coarse)` flip mid-take; a mouse is still available through `setInput('mouse')`) -- and
keeps `Page.startScreencast` frames with their timestamps; `demo-script.mjs` is the storyboard;
`demo-encode.py` (imageio-ffmpeg's bundled ffmpeg) cuts the MP4 and GIF. Re-record: start this repo's `harness`
preview server (`.claude/launch.json`, python http.server on 8765 -- the recorder's default page is
`http://localhost:8765/.harness/demo.html`; pass another URL as the 4th argument), then
`node .harness/demo-record.mjs <takeDir> record` and `python .harness/demo-encode.py <takeDir> <outBase>`.

Six chapters, simplest first, all by finger: tap a light (the salon's door LEDs, green), tap one and
long-press three more into a group (workshop, then kitchen ceiling, Hotbox pendant, workstation: cyan), lasso
(blue), tap a room (kitchen yellow, bedroom red), hold-then-drag rectangle (violet), and a lasso round
the WHOLE building (it skips the empty street) followed by the owner's Random Colors script button
(`script_buttons[1]`), so every colour bulb gets a random hue and the light field shows the pools
mixing where they overlap -- that random mix is the closing shot. `demo.html`'s hass model follows the owner's
`scripts.yaml` (`set_one_light_to_a_random_color`, read off the HA share): only colour-capable lights
(hs/rgb/xy) are touched, a light already in a colour mode moves to (current + 25 + random 0..310) % 360
-- never within 25 deg of where it was -- saturation 100, off lights come on, brightness kept. (The
real script also fades over 1 s per light; the model lands every colour in one update.) The model also
gives the owner's two bathroom bulbs their real capability, ZHA brightness-only, so neither the group
nor the shuffle can colour them -- the group took the kitchen ceiling instead of the bathroom, and
the shuffle colours 47 of the 49 it receives. (The card painted an 'on' light with no colour in its
`#ffa500` fallback when that take was recorded, so the bathroom glows orange all take long -- that
orange is not the shuffle's. Since v1.60.0 such a light is white (§3), so the committed demo shows
an older look until it is re-recorded.)
WHICH random draw: any draw is an outcome the button can produce, so `runScript` picks one
deterministically by score -- of seeds 1..2000, the best over light pairs within 240 CSS px: -3 per pair
under 25 deg apart, +1 per pair 60-150 deg apart (those mix into a vivid third colour). Take 25: seed
1804, 22 of 270 pairs still under 25 deg (a typical seed has ~38); `?seed=` forces one. The script
returns per-step state checks (single 1, group 4, lasso 17, Kitchen 3 outlined, Bedroom 2, rectangle
8, all 49 across 11 rooms -- the 11 UV plugs are group-exempt -- the script call with 49 lights, 47
on in RGB, the chosen draw, each clear 0) plus `hover` (every interval the card showed its mouse room tint -- must be
empty), and `frames.json` carries `lags` (input acks over 60 ms), `longTasks` and `rafGaps` (page
frames over 60 ms apart); the encoder writes `timeline.json` (every mark's time in the cut). Read them
before looking at a single frame.

**The encoder retimes, as the storyboard declares in `result.cuts`, keyed to its marks** (whose `wall`
is the screencast's own clock): `ramp` plays both lasso strokes 4x fast (they are DRAWN at quarter
speed -- the README caption says so -- so the card's own animations in those windows, the band's
marching dash (stepped since v1.57.0: ~15 changes a second at 1x) and the drag-start fade, run 4x too; the selection rings no longer animate in the icon modes, they arrive in one frame), and `still` caps every mid-chapter still at 0.8 s. A held frame means
nothing changed -- the screencast sends no frame for a still page -- so that cut cannot make anything
jump (a near-still run of tiny changes, like a fading halo, is not capped). The GIF is then ROTATED to
open 0.4 s into the outro: a GIF that is not playing (GitHub pauses them for visitors with reduced
motion) shows its first frame, and that should be the finished house, not the loop dip's #111. The MP4
is not rotated (it has the same ramp and cuts). Take 25 (shipped): 61.6 s, GIF 10.5 MB at 1100 px,
MP4 2.30 MB; the loop dip is 0.25 s each way.

**Take 25 predates v1.57.0's look**, and was not re-recorded for it. It shows the icons' old
drop-shadow outline (now a crisp stroke, with a faint dark band inside an unlit glyph, §8a), a gliding
lasso dash (now stepped, §4) and selection rings that fade (now instant in the icon modes, §8a). A
re-record would show all three.

Traps, each hit once:
- **Touch, because of the mouse's hover.** With a mouse, leaving a light or a floor crosses some room
  long enough (~220 ms) for the hover tint to wash it pink -- read as "the room got selected", worst in
  the single-light chapters. A finger sends the page nothing between contacts, so the recorder moves
  only the overlay dot (`movePtr`).
- **The lasso's frame rate depends on the session.** Takes 5-9 drew it at ~55 fps; takes 10-20, on the
  same machine and page, at ~16-25 fps with a finger or a mouse, page frames 60-100 ms apart and moves
  acked 60-230 ms late; takes 21-22 at ~50 again with no page frame over 60 ms apart. So it comes and
  goes. Not the card's JS (~5 ms a move), and no switch tried changed it -- page variant, Chrome flags,
  process priority, DPR, `--disable-gpu`. Cause never found. What copes with it, kept as insurance: the stroke is drawn at quarter speed and ramped 4x; pressed moves are PIPELINED
  (two or three in flight -- awaiting each 165 ms ack sent ~6 samples a second, and a 2x ramp alone still drew in
  40-130 px hops); and `stroke()` sends every CONTROL POINT after draining the pipe, or a corner is cut
  and a lamp dropped (16 or 15 instead of 17). Its easing has a linear share: a pure cosine at quarter
  speed stayed inside the 12 px slop for the whole 450 ms swap hold, the card read hold-then-drag, and
  the "lasso" became an additive rectangle (take 20: 4 lights). The lasso's bottom corners also got
  room -- the desk lamp (88.2, 94.2) and the buddha (98.5, 93.2) sat within 1-1.5% of the outline --
  and the stroke is CLAMPED 4 px inside the plan: a Catmull-Rom through the right-hand corners overshot
  by 2-3% and the finger left the card for a few frames while the clipped band could not follow.
- **Nothing moves through a hiccup.** In the slow takes (10-18), after most selection changes the page
  stalled 100-130 ms within ~0.8 s, and separately the screencast dropped ~150-250 ms of frames
  somewhere in ~1.0-1.7 s after a selection or a hue release while the page kept rendering; a dot moving
  through either jumped on playback (promoting the overlay with `will-change` and acking frames before
  writing them did not help). Takes 21-22 show only 133-167 ms drops at each hue PRESS, with the dot
  resting on the bar. So the script waits STILL until both have passed -- 1.5 s after each hue drag, until 1.7 s
  after a selection before travelling to the bar -- and the encoder cuts those stills down.
- **Every press target is chosen after the panel lands.** The panel (420x263) TRACKS the selection:
  `free()` keeps taps off it (and the clear taps off its parked box too), and every light press goes
  through `hittableLight(id)` (`elementFromPoint` must return that marker). It also decides the group's
  order: the single light's panel sits over the workshop, so chapter 1 ends with a clear (the group's
  panel then snaps in -- the card does not slide a hidden panel), and the group starts at the WORKSHOP,
  whose panel lands right and stays there for every hold, so it never slides under a held finger.
- **The single light must not light a room.** The lounge ceiling (2850 lm) washed its whole room green
  and read as a room result; the door LEDs change one marker among a dozen warm ones (their wide, faint
  pool does tint the lounge through the doorway a little -- no room reads as selected).
- **Clears only where they matter**: after chapter 1 (above), before the rectangle (a HELD drag ADDS with
  `room_tap` on) and after chapter 6 (no rings, no panel on the closing shot). A plain lasso and a room
  tap replace the selection by themselves -- chapter 6's whole-building lasso included.
- **Warm-up before the take**: the panel's first appearance costs the page ~170 ms; `demo.html` selects
  and clears one light before `DEMO_READY`, as a dashboard that has been used once already has.
- **Touch showed a card bug the mouse never did**: Chrome's tap highlight drew a dark 35x35 square over
  each touched marker's box for ~200 ms. Fixed in the card in v1.56.3 (`-webkit-tap-highlight-color:
  transparent` on `:host`); takes before it show the square.
- **Screencast frames come at CSS size whatever the DPR**, and a still page sends none -- so the
  recorder writes `endTs` and the encoder holds the last frame until it, or the closing beat vanishes.
- **No recolour near the selection magenta** (the kitchen was pink once, and read as still selected),
  and each hue PRESS lands on a hue no chapter ends on: pressing the bar sets the colour at once.
- **The hold ring is an annotation on the finger**: white, never the band colour, r=28 so it clears the
  card's own selection ring (r~17, which it used to sit exactly on, reading as card UI), and it fades
  over the last ~12% of its fill and `.held` keeps it at opacity 0 with no transition, so it is gone on
  the frame the card answers (dropping the animation used to reset the circle to full opacity while the
  svg faded, and it blinked back for ~150 ms). The card draws nothing
  during either hold -- a light hold answers only when it lands, and a swap hold in the street (on
  purpose: a hold on a floor would arm that room) shows nothing until the drag. After a tap or a hold
  the finger lifts AWAY (`liftAway`, to the first `liftSpot` offset whose dot covers no marker -- the door
  LEDs' 'down' landed on a UV lamp; the straight offsets are 32 px, because anything under the marker's
  half-box plus the dot's radius could never pass) so the new ring is not covered; the tap ripple plays only for taps.
- **GIF: error-diffusion dither, except where the storyboard says (`result.cuts.bayer`), a
  frame-multiple length and `-final_delay`.** Error diffusion (sierra2_4a) re-dithers the whole changed
  rectangle every frame, so ffmpeg's transdiff can mark nothing unchanged as transparent; chapter 6's
  lasso, whose marching outline spans the whole plan, cost ~6.5 MB for its 4 s that way and the take
  16.6 MB. An ordered (Bayer) dither is fixed per pixel, so only real changes are re-sent -- but over the
  whole take it looked worse (take 24, all Bayer at scale 1, 8.9 MB): the red bedroom became a red disc
  with a contour, the hue bar showed 16-28 px plateaus, and flat floors and the page got a 4x4
  crosshatch. So Bayer only inside that stroke, Sierra everywhere else, one shared palette. The window's
  edges are SNAPPED (`snap: true`) to the heaviest frame change within 0.8 s after each mark -- the band
  appearing after `stroke6`, the release committing after `all-up` -- because a grain switch on a still
  frame shows (ending at `stroke6-end`, 0.2 s before the lift, it blinked) while on a frame that changes
  anyway it does not; it also lets the frozen frames before the release re-send nothing. 10.5 MB. The
  default `bayer_scale` (2) bands worse still. A 10 ms last frame is clamped to 100 ms by browsers.
- **README embeds are absolute URLs**: HACS empties relative `src`/`href` in HTML, and a repo-relative
  `.mp4` link on github.com is a download, so the MP4 goes through jsDelivr (`video/mp4`).
