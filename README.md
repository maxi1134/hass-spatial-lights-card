<p align="center">
<a href="#installation"><img src="https://img.shields.io/badge/Installation-purple" alt="Get it running"></a>
<a href="#light-on-the-floor-plan"><img src="https://img.shields.io/badge/Light%20%26%20Walls-blue" alt="The reason this fork exists"></a>
<a href="#the-full-size-editor"><img src="https://img.shields.io/badge/Wall%20Editor-cyan" alt="Draw your floorplan"></a>
<a href="#selecting-lights"><img src="https://img.shields.io/badge/Lasso-orange" alt="Draw any shape you like"></a>
<a href="#the-controls"><img src="https://img.shields.io/badge/Controls-red" alt="Four bars, and they get out of the way"></a>
<a href="#options-this-fork-adds"><img src="https://img.shields.io/badge/Options-green" alt="Only the new ones"></a>
<a href="#troubleshooting"><img src="https://img.shields.io/badge/Troubleshooting-violet" alt="When it misbehaves"></a>
<br></p>

<h1><p align="center"> Spatial Lights Card &mdash; maxi1134 fork </p></h1>

This is a fork of [Mihonarium/hass-spatial-lights-card](https://github.com/Mihonarium/hass-spatial-lights-card),
and all credit for the original card goes there.

**This README documents what the fork adds and what it changed.** The fork branched
off upstream at
[`cdff763`](https://github.com/Mihonarium/hass-spatial-lights-card/tree/cdff763), and
for everything below that I did not touch &mdash; presets, effect presets, adaptive
lighting, canvas elements, custom CSS, theming, and most of the base configuration
&mdash; [upstream's README as it stood then](https://github.com/Mihonarium/hass-spatial-lights-card/blob/cdff763/README.md)
is still the reference. I used to say all of that "works here exactly as it does
there". It no longer does, and these are the places where the two cards part ways:

- **The colour wheel is gone.** Four [colour bars](#colour-bars) replace the wheel
  and the brightness and temperature sliders, so upstream's *Color Wheel* and
  *Brightness & Temperature Sliders* sections do not describe this card.
- **The glow has one renderer: the light field.** Upstream's *Glow Effects* section
  describes the original renderer, which draws each light as its own element. This
  fork no longer has that renderer (since v1.58.0). Every projected light is drawn by
  the [light field](#light-diffusion-light_field), your `glow` keys still say what
  each light emits, and `glow.blur` and `glow.edge_softness` are accepted but do
  nothing. If you are coming from the original card, read
  [Coming from the original card's glow](#coming-from-the-original-cards-glow).
- **Per-light settings can live under the light.** The per-light maps (`positions`,
  `size_overrides` and the rest) still work here, but a light's settings can also sit
  under the light itself in `entities:`, and this fork's visual editor saves them that
  way. The upstream card cannot read that form, so keep a copy of your YAML if you
  might go back. See [Per-light settings, in one place](#per-light-settings-in-one-place).
- **A light with no colour of its own is white** (since v1.60.0), on its marker and in
  the light it throws. Upstream paints it orange (`#ffa500`).
- **Plans are fitted, not cropped:** `background_image` defaults to `fit: contain`
  where upstream used `cover` &mdash; see [Uncropped plans](#uncropped-plans). And the
  snap grid is drawn only while you edit the card, not over the plan on your
  dashboard.

Upstream has kept going since `cdff763`: 38 more commits, which add `undo` /
`undo_external`, `light_single_tap`, `highlight_group_members`, `group_diamond` and
`mobile_controls_layout`. **None of those six options are in this fork**, which is why
I point at upstream's README from before them rather than at its current one.

I have 130-odd Zigbee devices and a good chunk of them are lights. The original
card solved the hard half of the problem: it put them on a floor plan, so you
grab a room by dragging a box round it instead of scrolling a list of names.

What I wanted on top was for the **plan itself to do the work**. If the plan is
how you find a light, the plan should also show you what that light is *doing* &mdash;
so the light lands on the floor, it mixes with the light next to it, walls stop
it, and an open door lets it through.

<p align="center">
<img width="880" alt="On a floor plan: a tap on the salon's door LEDs selects just that one light among a dozen and turns it green; a tap on the workshop light, then a long press on one light each in the kitchen, the Hotbox and the workstation, gathers four lights that turn cyan together; a freehand lasso drawn round the lights along the hallway, the entrance and the far side of the salon turns them blue; a tap on the kitchen floor outlines the room and turns its three lights yellow, and a tap on the bedroom turns its two red; then a press held still and dragged draws a rectangle over half the patio's string lights, which come on and turn violet, and two Hotbox lights, which turn violet too; finally a lasso drawn round the whole building selects every light but the UV lamps, which are exempt from group selection, and a script button running my Random Colors script gives each colour bulb its own colour, so the colours mix wherever their pools of light overlap" src="https://raw.githubusercontent.com/maxi1134/hass-spatial-lights-card/main/docs/demo_maxi.gif" />
<br><sub>Tap a light; tap one and <a href="#long-press-builds-a-group-on-touch">hold more</a> to build a group; lasso; tap a room; hold for a rectangle; lasso everything and <a href="#script-buttons">shuffle the colours</a> &mdash; on my own plan, with <code>selection_mode: lasso</code>, <code>selection_swap_hold: 450</code> and <code>room_tap: true</code>. Both lasso strokes were drawn slowly and play at 4&times; speed. Also as an <a href="https://cdn.jsdelivr.net/gh/maxi1134/hass-spatial-lights-card@main/docs/demo_maxi.mp4">MP4</a>.</sub>
</p>

<p align="center">
<a href="https://my.home-assistant.io/redirect/hacs_repository/?owner=maxi1134&repository=hass-spatial-lights-card&category=plugin"><img src="https://my.home-assistant.io/badges/hacs_repository.svg" alt="Open your Home Assistant instance and open this repository inside the Home Assistant Community Store."></a>
</p>

---

## What this fork adds

| | |
| --- | --- |
| **[Light diffusion](#light-diffusion-light_field)** | Every light paints onto one shared surface, so overlapping pools genuinely mix instead of stacking. Red over blue gives magenta, not two circles. |
| **[Walls and shadows](#walls-and-shadows)** | Draw walls on the plan and light stops at them, with exact shadows solved by ray-casting &mdash; it wraps around a wall's end precisely where geometry says it should. |
| **[Doors](#doors--walls-that-open)** | A wall can be tied to a `binary_sensor`, so it blocks light only while the door is shut. |
| **[The full-size editor](#the-full-size-editor)** | Draw walls, place, add and remove lights, and see the rooms a tap selects, on a near-fullscreen plan instead of a 250px preview pane. |
| **[Rotating the plan](#rotating-the-plan)** | Turn the whole layout 90/180/270&deg;: lights, zones, walls, image and emission directions together. Non-destructive &mdash; nothing you placed is rewritten. |
| **[Colour bars](#colour-bars)** | The colour wheel is replaced by four bars: a vertical brightness bar beside colour, saturation and temperature. Easier to aim than a 128px circle. |
| **[Only the bars that apply](#only-the-controls-a-light-actually-has)** | A bulb that only does white does not get a hue bar, and one that only switches gets an Off &#124; On control instead. |
| **[Tap a room](#tap-a-room-to-select-it)** | Tap the floor of a room to select every light in it, hold to add a second room. Rooms come from the walls you already drew. |
| **[Opens on its own room](#a-wall-tablet-that-opens-on-its-own-room)** | A wall tablet opens the map with its own room already selected, and goes back to it when nobody has touched it for a while. One template serves every tablet. |
| **[Lasso selection](#lasso-draw-any-shape-you-like)** | Draw a freehand outline instead of a rectangle, and hold to borrow the other shape for one drag. |
| **[Draggable controls](#overlaid-controls-that-get-out-of-the-way)** | Overlaid controls can be dragged anywhere on the plan, follow the group you select, and shrink to fit the plan rather than scrolling. |
| **[Script buttons](#script-buttons)** | Run any script, scene or service against the lights you have selected, from a button in the controls. |
| **[Max lumens](#max-lumens)** | Tell the card what a bulb actually puts out and the light on the plan matches. |
| **[Not affected by group selection](#not-affected-by-group-selection)** | Mark the UV projectors so a drag-select never sweeps them up. |
| **[Uncropped plans](#uncropped-plans)** | The canvas adopts your plan's own aspect ratio, so nothing is cropped, stretched or letterboxed at any card width. |
| **[Per-light settings in one place](#per-light-settings-in-one-place)** | Everything about a light sits under that light in `entities:`, instead of in eleven separate maps at the top of the YAML. |

Plus a few smaller ones: plan-relative (`%`) glow sizes so a plan looks the same
at every card width, a configurable control-bar height, per-light
[disable-glow](#disable-glow-per-light), a
[wall colour](#wall-colour), and light labels that stay legible over projected
light.

---

## Installation

### Via HACS (Recommended)

This fork is not in the default HACS store, so HACS has to be told where to find
it. Once. After that it updates like any other card.

#### 1: Open it in HACS

<a href="https://my.home-assistant.io/redirect/hacs_repository/?owner=maxi1134&repository=hass-spatial-lights-card&category=plugin"><img src="https://my.home-assistant.io/badges/hacs_repository.svg" alt="Open your Home Assistant instance and open this repository inside the Home Assistant Community Store."></a>

HACS will offer to add `maxi1134/hass-spatial-lights-card` as a custom
repository. Accept it, then install the card.

#### 2: Or add it by hand, if that button does nothing for you

- HACS &rarr; the three-dot menu &rarr; **Custom repositories**
- URL: `https://github.com/maxi1134/hass-spatial-lights-card`
- Type: **Dashboard**
- Then find **Spatial Lights Card** in HACS and install it.

#### 3: Reload your browser when prompted

Voila! The card now shows up in your card picker. A card added from the picker starts
with up to three of your lights on it and light projection on
(`light_field: {enabled: true}`), so you see the light field straight away. Switch
**Project light onto the plan** off in the editor if you would rather not.

> **Already running the upstream card?** Remove it in HACS first. Both
> repositories are named `hass-spatial-lights-card`, so HACS installs them to the
> same path &mdash; `/config/www/community/hass-spatial-lights-card/` &mdash; behind the same
> dashboard resource URL, and whichever updated last wins. Your dashboard YAML
> needs no changes either way: the card type is `custom:spatial-light-color-card`
> in both. The one thing that does not travel back is a card saved in this fork's
> visual editor: it writes [per-light settings](#per-light-settings-in-one-place) in
> a form the upstream card cannot read.

---

### Manual Installation

```bash
# Copy the file
cp hass-spatial-lights-card.js /config/www/
```

Then register it as a resource. Settings &rarr; Dashboards &rarr; (three dots) &rarr;
Resources, or in `configuration.yaml`:

```yaml
resources:
  - url: /local/hass-spatial-lights-card.js
    type: module
```

---

## Light on the floor plan

This is the part I forked the card for.

### Light Diffusion (`light_field`)

The original card gives each light its own element, so where two glows overlap
the topmost simply wins and the colours never mix &mdash; and each light's wall
shadow is a bitmap mask cut to that element's own box.

The light field replaces all of that with one shared canvas layered over the plan.
Every light paints onto that single surface **additively**, so overlapping lights
merge like real light: a red pool crossing a blue pool is genuinely magenta and
genuinely brighter. Walls become true occluders that **cast shadows**, computed
as exact visibility polygons rather than approximated with a bitmap mask.

Since v1.58.0 it is the only way this card draws light. The original per-light
renderer is gone, and so is the choice between the two.

```yaml
light_field: true      # shorthand for {enabled: true}
```

That single line is enough. Every light diffuses its own colour across the plan,
and any walls you have configured block it. A light with no colour of its own &mdash; a
plain dimmable bulb, an on/off one, or one whose integration reports no
`rgb_color` &mdash; throws white light and gets a white marker (it was orange before
v1.60.0). A colour you set for it under `color` still wins.

#### Which lights project

A light is drawn when it is on and projection is on for it. Three settings decide
that, and the most specific one you have set wins:

1. **That light:** `enabled` in its own `glow` settings, under its entry in
   `entities:` (or in `glow_overrides`, the old way). The editor's
   [Disable glow](#disable-glow-per-light) writes `false` there.
2. **The whole card:** `glow.enabled`, which is what the editor's **Project light
   onto the plan** switch writes.
3. **Neither set:** `light_field.enabled`. `true` projects every light; `false`, or
   no `light_field` at all, projects none.

So `glow: {enabled: true}` lights the plan just as `light_field: true` does,
`glow: {enabled: false}` keeps it dark even with `light_field: true`, and a card
that sets none of the three draws no light and gets no light canvas at all (only
the walls, if you [ask to see them](#walls-and-shadows)). The same goes for a card
without `light_field: true` where every light ends up switched off, say
`glow: {enabled: true}` with **Disable glow** on each one: no light, no canvas.
`light_field: {enabled: false}` is still accepted. It no longer picks a renderer;
it just means "do not turn projection on for lights nobody configured".

```yaml
light_field:
  enabled: true
  over_plan: normal    # how the layer blends with the plan
  exposure: 1.0        # global brightness of the diffusion
  radius: '25%'        # reach for lights with no emission settings of their own
  samples: 5           # soft shadows: 1 = hard edges, 3/5/9 = penumbra
  source_radius: 8     # emitter size, only used when samples > 1
  ambient: 0.15        # a wide, faint second wash
```

| Key | Default | Meaning |
|-----|---------|---------|
| `enabled` | `false` | Projects every light whose `glow` does not say otherwise. `false` leaves it to `glow.enabled` and the per-light overrides &mdash; see [Which lights project](#which-lights-project) |
| `over_plan` | `normal` | `normal`, `screen`, `multiply`, `plus-lighter`, `overlay`, `soft-light`, `hard-light` |
| `blend` | `lighter` | How lights accumulate with *each other*: `lighter` (additive) or `screen` |
| `exposure` | `1.0` | 0&ndash;4 multiplier on the layer's alpha |
| `radius` | `'19%'` | Reach for a light with no emission settings of its own (no `glow` key besides `enabled`). A percentage of the canvas, or a plain number for CSS px |
| `falloff` | `smooth` | Falloff for those same lights. Same curves as `glow.falloff` |
| `samples` | `1` | `1`, `3`, `5`, `9` &mdash; area-light samples for soft shadows |
| `source_radius` | `6` | px emitter radius; only meaningful when `samples > 1` |
| `ambient` | `0` | 0&ndash;1 second, wider, low-intensity pass |
| `ambient_reach` | `2.5` | Reach multiplier for that pass |
| `quality` | `auto` | `auto`, `low`, `medium`, `high` &mdash; backing-store resolution |
| `max_pixels` | `2600000` | Backing-store budget in device pixels |
| `render_scale` | `1` | Opt-in, `0.25`&ndash;`1`. Paints the light at that fraction of the backing store's resolution and stretches it over the plan; walls stay sharp. `1` = off. In the editor: **Render scale** under Diffusion |
| `show_walls` | `auto` | `auto` (only while drawing), `always` (also on the live dashboard), `never` |
| `wall_color` / `wall_width` | grey / `2` | Appearance of the drawn wall outline &mdash; see [Wall colour](#wall-colour) |

**Choosing `over_plan`.** `normal` reads correctly on any plan and is the
default. `screen` suits dark blueprints (it is a no-op over white). `multiply`
suits white plans and is the most physically literal &mdash; a white floor under a red
bulb really does look red &mdash; but it crushes a dark plan toward black.

**Your `glow` config is what each light emits.** `glow` and `light_field` are not
two features: `glow` says **what each light emits** (shape, size, direction,
spread, intensity, falloff, colour) and `light_field` says **how that emission is
composited**. The editor presents them as one **Light Projection** section: the
on/off switch, then an *Emission* block for `glow` and a *Diffusion* block for
`light_field`, both shown while projection is on, and **Show walls** at the end,
which is always there.

The field reads your emission settings once the card-level `glow` block has any
key besides `enabled`; whatever you leave out takes the `glow` defaults (a 60 &times;
80 px cone pointing down). With nothing but `enabled` there &mdash; or no `glow`
block at all &mdash; every light gets a round pool of `light_field.radius` instead,
and the `shape`, sizes and `intensity` in a light's own `glow` settings are not read
either (a per-light `color` there still is). Give the card-level block any emission key and the
overrides' shapes, sizes and intensity start to count. In the editor you do not have
to think about it: changing a light's own Shape, Direction or Intensity writes the
pool into the card-level block first, so the change shows up straight away. Clearing
those rows again tidies up after itself: since v1.60.0 a light whose own glow settings
end up empty loses the `glow: {}` it used to be left with.

That jump from pool to cone is easy to trip over in the editor: switch projection
on, nudge Intensity once, and every light used to shrink to a little cone. So the
*Emission* rows now show the pool you are actually looking at (Shape *Round*,
Width and Length twice the reach, the reach's falloff), and the first thing you
change there writes those values into `glow` along with your change. The pool stays
a pool and only what you touched moves (on lights with no per-light shape or
intensity of their own: those start to count at that moment, see above). Pick
*Oval* or *Cone* next and it starts from the size of the pool. Clearing a box that
only shows the pool changes nothing; the value comes back. On a turned plan (`plan_rotation`) it also writes a
`direction` of 360 minus the turn, which you will see in the Direction box. A round
pool ignores it, but it is what keeps the walls' shadows exactly where they were,
and if you later pick a directional shape it starts out pointing down the
*screen*, as does any per-light shape with no direction of its own. Set Direction
to taste after that.

Once that has happened, **Reach** under Diffusion no longer resizes anything: it
only sizes lights that have no emission settings, and now they all do. Change Width
(and Length) in the *Emission* block instead. The editor says so: from that moment
Reach is greyed out, with a note underneath explaining why.

**Reach** takes a percentage of the canvas (`19%`, the default) or a plain number for
CSS px (`190`), exactly like `light_field.radius` in YAML, and keeps whichever you
typed. A decimal comma works too (`25,5%`). Empty it to go back to the default. A
value the card could not use (`0`, `-5`, `abc`, `19%abc`) is not saved, and the box
shows the reach the card is actually using.

**`glow.blur` and `glow.edge_softness` do nothing** (since v1.58.0). They only ever
worked on the original renderer, where they faked soft edges on a hard-edged
element. Both are still accepted, so an existing config neither breaks nor warns,
and the editor no longer shows them. They do still count as "a key besides
`enabled`" above, so `glow: {enabled: true, blur: 12}` gets the cone, not the
pool. For a soft edge on the pool itself, use a `falloff` (or `gradient_stops`)
that fades out before the edge &mdash; `uniform` has a hard one. `samples` /
`source_radius` soften shadow edges, not the pool's own; set `samples: 1` for
crisp shadows.

Cost is modest: 12 lights against 30 wall segments with 5-sample soft shadows
measures ~6.5 ms for a full solve and ~1.1 ms once the visibility polygons are
cached. They are keyed on geometry only, so colour and brightness changes never
re-solve. A change to one light repaints only the part of the plan it lights.

**If the canvas is not there.** With no 2D canvas in the browser, or after the
field fails to draw, the card shows its markers with no projected light rather than
breaking (in `icon_only_mode` and `minimal_ui` the markers get their coloured halos).
There is no second renderer to take over any more. Since v1.60.0 the walls survive a
failed field: with `show_walls: always`, or while you are drawing them, they keep
being drawn, and only an error in drawing the walls themselves turns them off too. A
failure is retried the next time the card's config changes.

**On a slow tablet.** A wall tablet is usually the slowest screen in the house,
and the light field is the heaviest thing this card draws. If yours struggles, try
`render_scale: 0.5`, or pick `0.5` in **Render scale** under Diffusion in the editor.
It paints the light pools at half resolution and stretches
them over the plan &mdash; about a quarter of the fill work &mdash; while the walls
stay sharp. The price is softer shadow edges, most visible where a door gap throws
a hard shadow, which is why I left it off unless you ask for it. Choosing
**Full (1)** again removes the key. `quality: low` is
the other lever: it drops the whole canvas, walls included, to one device pixel
per CSS pixel.

### Coming from the original card's glow

Until v1.57.0 a config written for the original card &mdash; `glow: {enabled: true}`
and no `light_field` &mdash; still rendered with the original per-light renderer.
From v1.58.0 it renders through the light field. Nothing in your YAML has to
change, and the same lights light up, but it looks different:

- **Colours mix.** Overlapping pools add up (red and blue make magenta) instead of
  the top one covering the other, and no pool paints over another light's marker.
- **Shadows are exact.** Walls cast ray-cast shadows from each light. On a turned
  plan (`plan_rotation`) the old renderer cut round lights' wall shadows at the
  wrong angle, so their light crossed into the next room, a bug it had since
  v1.20.0.
- **Pools look tighter.** The old glows' gradients ran past the shape to the corner
  of its box; the field's gradients fade out at the shape's own edge. If a light looks
  smaller or dimmer than it did, raise its `width` / `length` or `intensity`.
- **No soft edges from `blur` or `edge_softness`.** Both are ignored, so a
  `uniform` falloff or a `custom` shape now has a hard edge.
- **A bare `glow: {enabled: true}` becomes a round pool** of `light_field.radius`
  (19% of the plan's width by default) instead of the small default cone. Add any
  emission key, `shape: cone` for instance, to get the cone back.
- **Per-light shapes need a card-level emission key.** With a bare
  `glow: {enabled: true}`, the `shape`, sizes and `intensity` in a light's own
  `glow` settings are not read (see [above](#light-diffusion-light_field)).
- **No fade.** A light that switches on or off appears or goes at once instead of
  fading over 400 ms.
- **Selection dims in proportion.** While something is selected, every other light
  paints at 30% of its own strength. The old renderer pinned them at 30% opacity,
  which made a faint glow *brighter* when you selected something.
- **Halos only where there is no pool.** In `icon_only_mode` and `minimal_ui` a
  light the field draws loses the coloured halo round its icon, since its pool now
  carries the colour. A light that does not project (one with **Disable glow**,
  say) keeps its halo. On a `light_field: true` card nothing changes: no icon has
  a halo while light is projected, as before.

In the editor, the *Renderer* select and the *Blur* and *Edge Softness* rows are
gone, the **Diffusion** settings show whenever projection is on, and **Show walls**
sits at the end of the section where you can reach it with projection off. If you would
rather keep the old look for now, v1.57.0 is the last release with the original
renderer (HACS, **Redownload**, pick `v1.57.0`); it still has the turned-plan
shadow bug.

### Sizes: percent, not pixels

`glow.width`, `glow.length` and `light_field.radius` accept **either** a plain
number (CSS pixels) or a **percentage of the canvas** (`'26%'`).

Use percentages. A pixel reach covers a different share of the plan at every card
width, so the same config renders differently in the editor preview, on a phone
and on a monitor. Light positions and walls are already percentages &mdash; the reach
was the one thing left that was not. Measured, one config at three widths:

| | 460 px canvas | 990 px | 1360 px |
|---|---|---|---|
| `width: 300` (px) | 56% of the plan | 26% | 19% |
| `width: '26%'` | 22% | 22% | 22% |

```yaml
glow:
  enabled: true
  shape: round
  width: 26%     # instead of 300
  length: 26%
```

Plain numbers still mean pixels, so nothing changes until you switch. Only
`light_field.radius` defaults to a percentage, being new here with no existing
configs to preserve.

### Walls and shadows

Walls are invisible line segments or boxes that stop light from expanding &mdash;
like the physical walls they represent. Upstream has line and box forms; this
fork adds the **polyline**, which is what the wall editor writes when you trace a
room and the tidiest way to hand-author one:

```yaml
glow_walls:
  - points: [[10, 10], [90, 10], [90, 60], [10, 60]]
    closed: true          # join the last point back to the first
```

Each adjacent pair becomes a segment, so a closed polyline of four points is a
room. Doors apply to the whole run, not to one edge.

> **Seeing your walls afterwards.** Walls are invisible on a live dashboard by
> default &mdash; they are occluders, not decoration. Set `light_field.show_walls:
> always` (in the editor, **Light Projection &rarr; Show walls**) to draw them
> permanently. That works on a card that projects no light too, so you can always
> check the geometry you drew:
> ```yaml
> light_field:
>   show_walls: always
> ```

### Doors — walls that open

This is my favourite one. Give a wall an `entity` and it only blocks light in one
state, so an open door genuinely spills light into the next room:

```yaml
glow_walls:
  - { x1: 40, y1: 20, x2: 40, y2: 45, entity: binary_sensor.hallway_door }
```

A wall with no `entity` is permanent, as before.

| Key | Default | Meaning |
|-----|---------|---------|
| `entity` | &mdash; | The entity that gates this wall. Any domain. |
| `blocks_when` | `closed` | `closed` blocks while the entity reads closed/off; `open` inverts it |

**What counts as open**, per domain:

| Domain | Open when |
|---|---|
| `binary_sensor` (door, window, garage, opening) | state is `on` &mdash; a door sensor reads `on` when the door *is* open |
| `switch`, `input_boolean`, `light` | state is `on` |
| `cover` | state is `open` or `opening`, or `current_position > 0` |

So `blocks_when: closed` (the default) means the wall blocks light when the door
is shut &mdash; which is what you almost always want, and is why the default is not
simply "blocks when off".

An **unavailable, unknown or missing** entity blocks. A wall is the safe
assumption: a plan that silently springs a hole because a sensor dropped off the
network is worse than one that stays solid.

Doors work on boxes and polylines too &mdash; the entity applies to every side. And in
the wall editor, an open door is drawn as a dashed line, so you can see the
geometry without mistaking it for something solid.

The quickest way to make a door is inside the wall editor itself: **tap the wall**
and the inspector below the plan gives you *It's a door*, an entity picker, a
*blocks when* selector and the live verdict. The selected wall is highlighted in
gold, so on a plan with dozens of walls you can see exactly which one you are
editing.

### Wall colour

Under **Appearance &rarr; Wall Color** in the editor, or in YAML. It applies wherever
the walls are drawn, whether or not the card projects light:

```yaml
light_field:
  wall_color: "#8899aa"
  wall_width: 2
```

Any CSS colour works; an empty value falls back to a built-in grey. A value the
browser cannot parse degrades to that grey rather than turning every wall black.

### Disable glow, per light

The editor's per-entity switch is **Disable glow** &mdash; an opt-out. Turn it on and
that one light never projects, whatever the card is set to; leave it off and it
follows the card's **Light Projection** setting like everything else.

```yaml
entities:
  - entity: light.floor_lamp
    glow:
      enabled: false
```

That `glow:` sits under the light, so it is that light's override, not the card's
`glow` block (the old way, it went in `glow_overrides`; see
[Per-light settings](#per-light-settings-in-one-place)).

It never writes `enabled: true`, so it cannot pin a light on while projection is
off card-wide. If you *do* want one light lit while the rest of the card is dark,
that is still available in YAML &mdash; `enabled: true` in that light's own `glow`. It
just is not something a single checkbox can say without lying about the other two
states.

---

## The full-size editor

Wall drawing and light placement happen in the same modal, and it opens at nearly
the full viewport.

The card editor gives its preview a narrow column, and tracing a floor plan or
nudging a light in a 250px-wide pane is genuinely miserable. This is the
comfortable way to do either.

Open it from the card editor, from either end:

- **Walls &rarr; Draw walls on the plan &rarr; Open editor**
- **Positions &rarr; Place lights on the plan &rarr; Open editor**

A **Walls / Lights** switch in its header moves between the two modes without
closing it. **Done** (or a second `Esc`) closes it and keeps your work; **Cancel**
closes it and puts the plan back exactly as it was when you opened the editor &mdash;
every wall drawn, moved or deleted, and every light placed, in both modes.

**Zoom in to place things precisely.** Scroll (or pinch) to zoom on the point
under the pointer, `Ctrl`/`&#8984;`-drag or middle-drag to pan, and the &minus; / % / +
buttons in the header do the same. Click the percentage to fit the plan again.
Every gesture works the same zoomed in, so a light can be nudged a fraction of a
percent rather than a whole one.

It sizes itself to your plan: at most 95% of the viewport in either direction, as
tall as will fit, and only as wide as the plan's own shape needs &mdash; so a portrait
plan gets a portrait editor rather than a narrow strip in the middle of a wide
empty one.

### Drawing walls

Typing four numbers per wall is a terrible way to lay out a floor plan, so the
editor gives you a real drawing surface. The **Walls** section shows a count, e.g.
"Walls (6)".

| Gesture | Result |
|---------|--------|
| Drag | Draw a wall. Starting on an existing corner **attaches to it exactly**, so a run joins with no gap |
| `Esc` | End the run (the next drag starts a fresh wall) |
| **`Shift`**-drag a corner | Move that corner &mdash; **every wall meeting there moves with it**, so a traced room stays closed |
| **`Shift`**-drag a wall's body | Move the whole wall |
| **Tap** a wall | Select it &mdash; the inspector below the plan turns it into a door and picks the entity |
| **Right-click** a wall (mouse only) | Remove it |
| Long-press a wall, or hover + `Delete` | Remove it |
| Hold `Alt` | Ignore snapping |
| `Ctrl`/`Cmd` + `Z` | Undo the last wall edit |

Plain dragging always **draws**; `Shift` is what modifies existing geometry. That
way, running a new wall out of a corner &mdash; the thing you do dozens of times while
tracing a plan &mdash; needs no modifier, and does not nudge the corner it attaches to.
Adjusting a corner is the occasional action, so it takes the key.

Snapping is **on** while drawing: endpoint-to-endpoint first, then 45&deg; angles, then
the grid. That is deliberately the opposite polarity to dragging lights, where
`Alt` *enables* snap. An unclosed corner is invisible while you draw it and
extremely obvious later, when light leaks through the gap.

Walls you draw are written back to `glow_walls` as ordinary line segments, so they
stay editable as YAML.

### Placing lights

The same editor places lights: **Positions &rarr; Open editor**, or switch to **Lights**
in its header. Drag a light to move it, tap one to see which entity it is, hold
`Alt` to ignore the grid. Walls stay visible as reference, because placing a light
means placing it relative to a room.

Selecting a light in the editor's **Entities** list also highlights it on the plan
in gold. On a plan with twenty lights, a list row tells you nothing about where it
actually is.

#### Adding and removing lights without leaving the plan

Laying out a floor plan is one job, and it used to take two windows: pick the
entity in the **Entities** list, close the editor, open it again, find the marker
HA dropped somewhere, drag it where it belongs. The panel under the plan does both
now.

**Add a light** by picking it in the panel and then **clicking where you want it**.
A dashed ghost follows the pointer while you choose, snapped to the same grid a drag
snaps to, so you can see exactly where it will land before you commit &mdash; `Alt`
ignores the grid, `Esc` or **Cancel** calls the whole thing off, and **Centre** drops
it in the middle of the view if you would rather not aim.

I built it the other way first: pick it, and the card put it in the middle of the
view for you to drag into place. That is one click fewer and it is worse, because
"the middle of the view" is a guess, and when something is already there the new
marker shuffles off somewhere else. You end up hunting for the light you just added.
One extra click buys you never doing that again.

**Remove one** by tapping it on the plan and pressing **Remove**. That takes its
position and every per-entity override with it, exactly as the list's own remove
button does &mdash; one answer to the question, so the two routes cannot leave
different leftovers in your YAML.

**A light listed twice keeps its settings until its last row goes.** A card can list
the same light two times, by accident or not, and each row is a marker. Removing one
of those rows from the editor's entity list used to take the light's position and
overrides with it, leaving the other row with nothing. Since v1.60.0 the settings
stay with the row that is left, and go only when you remove that one too.

Both land on the ordinary undo stack, so `Ctrl`/`&#8984;` + `Z` puts a light back
*with* its overrides. And **Cancel** still means what it says: the entity list is
part of what gets put back.

---

## Rotating the plan

**Positions &rarr; Rotate plan** turns the whole layout a quarter at a time, so you can
try your floor plan the other way round without re-placing a single thing. Lights,
zones, walls, the plan image and the direction each light throws its light all
turn together.

It is a **view** setting, not a rewrite. Everything you placed &mdash; each light's
`position`, `canvas_elements`, `glow_walls`, `aspect_ratio` &mdash; stays exactly as you authored it,
and the card applies the turn when it paints. Going back to 0&deg; restores your layout
precisely, and no arithmetic slip can scramble work you placed by hand.

```yaml
plan_rotation: 90     # 0 | 90 | 180 | 270, clockwise. Default 0.
```

Two things change shape on a quarter turn, unavoidably:

- **The card.** A wide plan becomes a tall one. In a fixed-width dashboard column a
  2:1 plan gets roughly four times taller, and the editor preview will need
  scrolling &mdash; the full-size editor is the comfortable way to work while rotated.
- **Nothing else.** Percent glow sizes are rescaled so a light still covers the
  same part of the room; plain pixel sizes are left alone, because a pixel is a
  pixel.

The turn needs a ratio to turn, and your plan image supplies one automatically. If
you have no background image (or `auto_aspect: false`), set `aspect_ratio` to the
plan's unrotated `W:H` and every orientation lines up. The card logs a warning
naming this if it is missing.

Icons keep their own upright orientation &mdash; `icon_rotation` is not touched, the same
way map labels stay level when you turn a map.

---

## The controls

### Colour bars

The colour wheel is gone. In its place are four bars in an L: brightness stands
upright on the left, as tall as the other three together, with colour, saturation
and temperature stacked to its right.

1. **Brightness** &mdash; the upright bar on the left. Drag **up for brighter**, down
   for dimmer, the way every physical dimmer in the world works. It is filled with
   the colour the lights are showing right now, *at* their current brightness:
   almost black at the bottom of the range, full colour at the top. It goes down
   to 1% but never to 0, so it dims a light without switching it off. The *swatch*
   stops darkening at 25%, so even a light dimmed right down still shows you which
   colour is set, while the bar keeps reporting the real level.
2. **Colour** &mdash; the full spectrum. Picking a hue here sets it at **full
   saturation**; use the bar below to walk it back toward white.
3. **Saturation** &mdash; pure hue on the left, white on the right. It sits directly
   under the colour bar because it modifies what that bar picked, and it stays
   where you put it until you pick a new colour.
4. **Temperature** &mdash; warm on the left, cool on the right. Its range follows your
   lights unless you pin it with upstream's `temperature_min` / `temperature_max`
   (Kelvin) or `temperature_range` (`[2200, 6500]` or `{min: 2200, max: 6500}`); an
   explicit `temperature_min` or `temperature_max` wins over the matching end of the
   range. Since v1.60.0 the editor's **Min Temperature (K)** and **Max Temperature
   (K)** rows show the range the card is using, `temperature_range` included, instead
   of two empty boxes. Editing one writes the range as `temperature_min` /
   `temperature_max` (an end left on *Auto* stays out) and drops `temperature_range`.
   Emptying one removes its key (back to *Auto*) instead of saving `null`. A value
   outside 1000-10000 K is ignored, and the boxes show the range in use again.

Brightness is upright because it is the one bar that is not a colour choice: the
other three pick *what* the light emits, brightness picks *how much*.

- **Tap/click** anywhere along a bar to jump straight to that value.
- **Drag** to sweep; the lights follow live, throttled to about seven updates a
  second so a long drag does not flood your connection.
- **Arrow keys** step whichever bar has focus.
- **Height** is yours: `color_bar_height` (px, default 34), or the **Control Bar
  Height** slider in the editor's **Display** section.
- A swipe that sets off *across* a bar (up and down on a flat bar, sideways on the
  brightness bar) puts the value back and sends nothing, so brushing a bar on the way
  past does not change your lights. The page does not scroll from a bar, though:
  start the scroll outside the bars.

There is no magnifier or full-screen picker any more either &mdash; a bar running the
full width of the controls has nothing left to aim at.

**Under the bars** sits one row: the power button, then your presets. On a phone it
is centred and uses the full width of the panel. Until v1.60.0 it was still squeezed
140px narrower to make room for the wheel that is no longer there, so the presets
wrapped into a thin column and made the panel taller than it needed to be. A row with
nothing in it (no power button, no presets) now takes no space at all.

### Only the controls a light actually has

There is no point showing a hue bar to a bulb that only does white. The picker
shows the bars your selection can actually obey, and nothing else.

| The light supports | You get |
|---|---|
| Brightness only | one **brightness** bar |
| Brightness + temperature | **brightness**, **temperature** |
| Colour (no temperature) | **brightness**, **hue**, **saturation** |
| Colour + temperature | all four |
| On/off only | an **Off &#124; On** control instead &mdash; see below |

The **brightness bar previews what the light emits**: its colour, at its current
level. A bulb with no colour of its own previews as white, so a plain dimmable
light reads as grey at half brightness rather than borrowing the colour of
whatever you had selected before it. Since v1.60.0 its marker and the light it
throws on the plan are white too, so the bar and the plan finally agree.

**With fewer than three bars, they all lie flat.** The upright brightness bar only
exists to stand alongside a column of three; with one or two there is no column to
match, so everything goes horizontal and full width.

Capabilities are a **union across the selection**, so grouping a plain dimmable
bulb with a colour one gives the whole group all four bars.

Colour and temperature **presets** stay visible but dimmed when they have no
target, rather than vanishing. A presets row that changed length would move
everything under your thumb every time you selected something different.

### Switch-only lights

Select a light that can only be switched &mdash; no brightness, no colour, no
temperature &mdash; and the colour bars are replaced by a single **Off | On** control
rather than four greyed-out ones.

- All selected lights **on**, or all **off** &rarr; that half is filled in.
- They **disagree** &rarr; neither half is filled, and a line underneath reads
  `2 on, 1 off`. Each button is a destination, so one press settles the whole
  group either way.

The panel is exactly the same height in all three states, so nothing moves under
your thumb while the lights catch up.

**Group it with a capable light and the bars come back**, for the whole group.

Scripts, scenes and effect buttons stay put throughout. `show_power_button`
controls only the small round toggle in the presets row &mdash; a switch-only selection
always gets the Off | On control, because otherwise it would have no control at
all.

### Overlaid controls that get out of the way

With `controls_below: false` the controls float over the plan. Upstream shows and
hides them; this fork makes them behave.

- **They get out of your way while you select.** The panel disappears the moment
  you start drawing a selection and comes back when you let go. You cannot use it
  mid-drag anyway, and with a lasso you are often drawing straight across it.
  Controls set *below* the plan are left alone &mdash; hiding those would collapse the
  card's height under your hand.
- **They fit the plan.** The picker is never taller than the floor plan it floats
  over, and rather than scrolling inside it, it trims its own padding first and
  then its bar height until it fits. A plan with room is left untouched. On a very
  short, wide plan (3:1 or flatter) even the smallest bars will not fit and it
  scrolls &mdash; `controls_below: true` is the better shape there.
- **They follow the selection.** Left alone they sit just clear of the lights you
  have selected, on whichever side has room, rather than parking at one end of the
  plan.
- **Drag them** by the grip at the top to put them wherever suits your plan. The
  position holds for the group you are working on &mdash; through state changes, resizes,
  a deselect and a reselect &mdash; and is remembered per card in your browser, so it
  survives a reload.
- **Selecting a different group puts them back beside it.** A drag is a nudge for
  the lights in hand, not a permanent pin, so you never have to undo it before
  moving on to another room.
- **Keyboard**: focus the grip and use the arrow keys to nudge it (hold Shift for
  bigger steps), or Escape to go back to automatic placement.
- **Double-click (or double-tap) the grip** to go back to automatic placement
  straight away, without changing the selection.
- They **compress** on a narrow card, shrinking their padding and wrapping the
  presets rather than spilling past the plan.

### Script buttons

Buttons in the controls that run a script against the lights you have selected.
This is the escape hatch for anything the card does not do natively.

```yaml
script_buttons:
  - script.flash_lights            # shorthand: icon and label are derived
  - script: script.wind_down
    name: Wind down
    icon: mdi:weather-night
  - script: scene.turn_on          # scenes are activated through scene.turn_on
    name: Movie
    icon: mdi:movie
    pass_entities: false           # do not send the selection...
    data:
      entity_id: scene.movie_night # ...send the scene instead
```

The script receives the entities as `entity_id`, so a script like this one gets
exactly the lights you had selected:

```yaml
flash_lights:
  fields:
    entity_id:
      selector: {entity: {multiple: true}}
  sequence:
    - service: light.turn_on
      target: {entity_id: "{{ entity_id }}" }
      data: {flash: short}
```

| key | default | meaning |
| --- | --- | --- |
| `script` | required | Any callable `domain.service`. Scripts can be named directly; scenes and automations go through `scene.turn_on` / `automation.trigger` with the entity in `data`. `service:` works as an alias. |
| `name` | from the service id | Button label and tooltip. |
| `icon` | `mdi:script-text-play` | Any mdi icon. |
| `target_key` | `entity_id` | The variable name the entities arrive under. |
| `data` | none | Fixed arguments merged into the call. |
| `pass_entities` | `true` | Set `false` to send no entities at all. |

With nothing selected the button falls back to `default_entity`, and failing that
to every entity on the card. Unavailable entities are dropped before the call, and
if nothing is left the button does nothing rather than erroring at you.

They can also be managed in the visual editor's **Presets** section, with an
entity picker for your `script.*` and `scene.*` entities.

---

## Selecting lights

### Lasso: draw any shape you like

A rectangle is the wrong shape for most rooms. An L-shaped living room, a run of
lights down a hallway, everything except the one lamp in the middle &mdash; none of
those is a box.

All three selection settings live in the editor under **Interaction**, so none of
this needs YAML unless you prefer it.

```yaml
selection_mode: lasso   # 'box' (default) or 'lasso'
```

Everything inside the outline gets selected, and **inside means inside** &mdash; draw a
U around a room and a light sitting in the notch is left out, where a rectangle
would have grabbed it.

**Cross your own line as much as you like.** Scribble, spiral, double back, loop
the other way round &mdash; anything sealed in by the outline is selected, however the
hand got there. A light in the middle of a pocket stays selected no matter how many
times the path crosses itself. Genuine notches, like the open side of that U, are
still notches.

The amber shading can come up short of that on a pocket you circled the opposite
way: the selection covers it, the highlight does not. It errs the safe way &mdash; you
always get at least what was shaded, never less.

The line glows, and the region it encloses washes warm amber as you draw, so you
can see what you are about to get before you let go.

Nothing else about selecting changes: same drag on empty canvas, same Shift/Ctrl
to add to what you already have, same live update as you draw. The shape is not
saved anywhere &mdash; it is a gesture, not a zone.

### Hold to borrow the other shape

Most of the time one shape is the right one, but not always &mdash; a lasso is overkill
for grabbing two lamps side by side, and a rectangle cannot follow an L-shaped
room.

```yaml
selection_swap_hold: 450   # milliseconds. 0 (the default) turns it off.
```

Press on empty canvas, **hold still** that long, then drag: that one drag uses the
other shape. On lasso you get a rectangle, on rectangle you get a lasso. Let go and
you are back to whatever you configured.

On a phone or tablet you get a double buzz when it takes, and with room taps off
the band also comes up under your finger and switches to the shape you are about
to draw, so you never have to guess whether the hold registered. With a mouse there
is nothing to see until you move &mdash; the band simply comes out as the other
shape. With [room taps](#tap-a-room-to-select-it) on, the band waits for you to
move as well; a hold that starts on a room's floor shows that room dashed instead,
because there the swap and the room hold are the same moment.

**It is off by default**, deliberately. Press, pause, drag is a gesture a hand
makes without meaning to, and nobody who has not asked for this should discover it
by accident. Moving before the hold completes just gives you the normal shape.
Values are clamped to 150&ndash;5000 ms.

In the editor it is **Interaction &rarr; Hold to Swap Shape**; leave the field empty to
keep it off.

### Tap a room to select it

Most of the time I don't want *some* lights, I want the kitchen. Drawing a lasso
around a room I already drew walls for is busywork, so now I just tap its floor.

```yaml
room_tap: true
```

**Tap the floor of a room** &mdash; anywhere between its walls, not on a light &mdash; and
every light in it is selected, replacing what you had. The room gets a soft fill
and an outline just inside its walls, in your [band colour](#the-colour-of-the-band),
and its name shows up in the controls' grip row. Nothing is written on the plan
itself.

**Tap it again to clear.** A quick double tap does nothing extra, so a tap you were
not sure registered is safe to repeat; it is the next deliberate tap that clears.
While your finger is down on an already-selected room, the grip row says
"lift to clear", so it never surprises you.

**Hold a room's floor to ADD it.** After the hold (your
[swap time](#hold-to-borrow-the-other-shape) if you set one, half a second
otherwise) the room gets a dashed edge, the lights it would add get dashed rings,
and the grip row reads `+ Hotbox · 3`. Nothing has changed yet; lift and it is
added. Like the long press on a light, it only ever adds, so repeating it is safe.
On a desktop, Shift-click a room to add it, and Shift-click again to take it back
out.

The rule that ties it all together: **quick replaces, held adds.**

| | Quick | Held first |
|---|---|---|
| **Lift on a room** | selects that room | adds that room |
| **Drag** | your lasso (or rectangle), replacing | the other shape, adding |
| **Lift outside every room** | clears, as always | clears, as always |

So a held drag is how you add a few loose lights to rooms you already have: hold,
then draw a rectangle round them. Voila!

**Where do rooms come from?** Your walls. The card floods the floor between them,
so it needs no extra setup if you already traced the plan in the
[full-size editor](#drawing-walls):

- **Doors always count as closed.** A room is the same room whether its door is
  open or not.
- **Small gaps are bridged.** Two wall ends facing each other across a doorway-sized
  gap are joined, so a doorway you left open while drawing does not merge two
  rooms. Turn that off with `room_auto_doorways: false` if it guesses wrong.
- **A space with no lights is not a room.** Tapping a closet does what tapping
  empty floor always did. A small walled pocket inside a room (a fireplace, a
  cupboard) taps as the room around it.
- **Lights that are [not affected by group selection](#not-affected-by-group-selection)
  stay out**, exactly like a drag-select.
- **Names come from Home Assistant areas**, the most common area among the room's
  lights. They are only ever a label; the walls decide what is in the room.

**See exactly what the card found.** Open the [full-size editor](#the-full-size-editor)
and press **Rooms** in its header. Every room gets its own colour, with its name and
how many lights a tap selects. Then:

- the doorways it closed on its own show as dashed lines in your band colour;
- your dividers show as dashed white lines;
- spaces with no lights are hatched;
- a light that no room will ever pick up gets a red dashed ring.

Tap a room, a doorway or a divider (in Walls mode) and the panel under the plan
tells you why it is there: which areas a room holds, which lights it skips, or
that a doorway only closes for rooms. It updates as you draw, so you can fix a
leaky wall and watch two rooms come apart. Voila! The button only appears once
`room_tap` is on.

**An open-plan space you think of as two rooms?** Split it with a divider. It is a
wall that only exists for rooms: it casts no shadow and is never drawn.

My hallway and entrance are one open space, and I want them as two rooms. So in the
full-size editor I switch to **Dividers** (between Walls and Lights) and drag a line
across where one ends and the other begins:

1. **Drag across the room.** The ends snap onto the walls you start and finish on
   &mdash; right where you let go along the wall, or onto the corner when you are
   right at one &mdash; so the split closes properly and a straight stroke stays
   straight. Hold <kbd>Alt</kbd> to place them freely.
2. **Watch it split.** The rooms are always shown in this mode, and they re-cut the
   moment you let go.
3. **Fix it the same way as a wall.** Tap a divider to select it (Delete in the panel),
   <kbd>Shift</kbd>-drag it or one of its ends to move it, right-click or long-press it
   to delete. <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes, and **Cancel** throws the whole
   session away, dividers included.

Voila! Your walls are never touched while you are in Dividers mode, and they are
still drawn, so you can see what you are splitting.

Prefer YAML? Same coordinates as `glow_walls`, in plan percent:

```yaml
room_dividers:
  - {x1: 82.57, y1: 19.23, x2: 82.57, y2: 32.14}   # Hallway | Entrance
```

**The controls stay off the room you picked.** The overlaid colour panel sits just
below the room, or above it, and only goes beside it when the plan is too short for
either &mdash; never on the floor you just tapped, so the outline that says what is
selected stays in view. If a room is simply bigger than the space around it, the
panel still keeps clear of its lights.

The panel covers part of the plan, so a room underneath it cannot be tapped until
it moves &mdash; it follows the selection, so picking another room usually clears the
way, and you can always [drag it](#overlaid-controls-that-get-out-of-the-way).

Selecting a whole room any other way, with a lasso or Ctrl+A, gets the outline
too. Select a stray light on top and the outlines go, because the outline would
claim more than is true. With four or more rooms selected they thin down to a fine
edge, so selecting everything does not paint the whole house.

Turn it on in the editor under **Interaction &rarr; Tap a Room to Select It**.

### The colour of the band

```yaml
selection_color: [80, 220, 255]   # or "#50dcff", or "rgb(80, 220, 255)"
```

The whole band follows it &mdash; the fill, the halo and the glow &mdash; and the bright core
of the line is derived from it, so it keeps looking luminous whatever hue you
choose. It colours the plain rectangle marquee too, since it names the band and not
one of its two shapes. Leave it out and you get the gold.

RGB rather than any CSS colour, because the band needs the same hue at four
different opacities and the components have to be separable. An unparseable value
falls back to the default rather than breaking the band.

The editor has a colour picker for it under **Interaction &rarr; Selection Band
Color**, which writes the hex form. A `[r, g, b]` triplet set in YAML shows up
there correctly too.

### Not affected by group selection

I have UV projectors in most rooms. They share the floor plan with ordinary lights,
and I very much do not want them swept up every time I drag a box around the living
room.

Open a light in the card editor's entity list and turn on **Not affected by group
selection**. From then on, that light:

- is **skipped by drag-select** and by select-all;
- is **left out of effect presets and script buttons** fired with nothing selected
  (which otherwise target every light on the plan).

It stays completely controllable, as long as you aim at it directly:

- **tap it** &mdash; selects just that light, replacing the selection;
- **long-press it** &mdash; adds it to the group you already have;
- **Shift/Ctrl/Cmd-click** or **Enter** &mdash; toggles its membership.

Naming it explicitly always wins too. Set it as `default_entity`, list it in an
effect preset's own lights, or name it in a
[`default_selection`](#a-wall-tablet-that-opens-on-its-own-room), and it gets targeted
normally.

```yaml
entities:
  - entity: light.uv_living
    group_exempt: true
  - entity: light.uv_bedroom
    group_exempt: true
```

### Long-press builds a group, on touch

A phone has no Shift key, so the long press does two jobs and the selection decides
which. With **nothing selected** it opens more-info, as upstream. While lights
**are** selected it **adds** the light you pressed to the group.

It only ever adds. Holding a light that is already selected changes nothing, so a
press you are not sure registered is always safe to repeat. To remove one,
Shift/Ctrl-click it on a desktop or press Enter with it focused; to drop the whole
group, tap empty canvas or hit Escape.

To reach more-info while a selection is live, clear the selection first &mdash; or just
right-click, which opens more-info on a desktop no matter what is selected.

### A wall tablet that opens on its own room

I have a tablet on the wall in most rooms, and they all show the same light map.
Whoever walks up to the kitchen tablet wants the kitchen lights nine times out of ten,
so making them tap the kitchen first was one tap too many. Now each tablet opens the
map with its own room already selected.

```yaml
room_tap: true
default_selection: "{{ kiosk_area }}"
default_selection_idle: 120   # optional: back to its room after 2 minutes untouched
```

That is one card for every tablet. `kiosk_area` is the tablet's own area in Home
Assistant, so the kitchen tablet opens on the kitchen and the office tablet on the
office. It needs the [Kiosk Satellite](https://github.com/jxlarrea/kiosk-satellite)
app on the tablet; [setting it up](#setting-up-a-kiosk-satellite-tablet) is three
steps.

**It selects exactly what a tap on the room selects.** Same lights, same outline, the
room's name in the controls, and (with overlaid controls) the panel placed beside the
room, not on it. When your plan image gives the card its shape, the default waits for
that image to load, so it picks the room as it is drawn on the finished plan.
The room is the one named after that area (names come from your
[areas](#tap-a-room-to-select-it)). With `room_tap` off, or when no drawn room is named
after that area, you get the area's lights on the plan instead (a light's own area,
else its device's), less the ones
[not affected by group selection](#not-affected-by-group-selection).

**When it applies:**

- **Whenever the map opens:** a page load, the card first showing up, and every time
  you navigate back to its view. Home Assistant shuffling cards around in a dashboard
  does not count, so that never throws away what you picked. (A card that leaves the
  page for 10 seconds or more without you going anywhere, say a conditional card shown
  again, counts as opening too.)
- **When the tablet wakes:** inside Kiosk Satellite, the screensaver ending or the
  screen coming back on counts as opening the map. If the map *is* the tablet's home
  view, nothing else would tell the card.
- **After `default_selection_idle` seconds with nobody touching the card,** so a
  shared tablet drifts back to its room. It is `0` (never) unless you set it, and
  anything else is clamped to 5&ndash;86400. A press, a scroll or a key on the card
  starts the count again, and it never pulls the selection out from under a finger
  that is still down. It goes back once, then waits for the next person.

**It never fights you.** If the template's answer changes (you moved the tablet to
another area, say), the card follows it, but only while nobody has changed the
selection since the default was last put in place. Pick something else and your
choice stays until the next time the map opens or the idle time runs out. The same
goes for a page that is still loading: tap a room before the default is ready, and
yours wins. And on a computer, a default nobody has touched leaves your keyboard alone:
Ctrl+A and Escape elsewhere on the dashboard work as they always did, until you click
into the map.

**Plain values work too.** One tablet, one room, no template needed:

```yaml
default_selection: kitchen        # an area, by its id or its name, in any case
```

Or a list, areas and lights mixed:

```yaml
default_selection:
  - kitchen
  - light.office_lamp
```

A comma list in one string (`kitchen, light.office_lamp`) is the same thing. A light
has to be on the plan, and it is selected even if it is
[not affected by group selection](#not-affected-by-group-selection), because naming a
light is pointing at it. An area is matched by its exact id first, then its exact
name, then the name in any case, so `Office` is the area called Office even if another
area's id happens to be `office`.

**The template** is rendered by Home Assistant, like a Markdown card's, with these
variables passed in:

| Variable | What it holds |
|---|---|
| `kiosk_area` | the Kiosk Satellite tablet's area id in Home Assistant |
| `kiosk_area_name` | that area's name |
| `kiosk_name` | the tablet's **Device name** in Kiosk Satellite |
| `kiosk_device_id` | the tablet's device id in Home Assistant |
| `kiosk` | `true` inside the Kiosk Satellite app |
| `user` / `user_id` | the name and id of the user the dashboard is logged in as |
| `query` | the page URL's query parameters, e.g. `query.room` |

They are always there. Outside Kiosk Satellite (a desktop browser, the Home Assistant
app on a phone) the kiosk ones are empty, and an empty answer leaves the selection
alone. So give the template a fallback if you want one:

```yaml
default_selection: "{{ kiosk_area or 'kitchen' }}"
```

A tablet with no area of its own can be handled in the template too:

```yaml
default_selection: "{% if kiosk_name == 'Garage Tablet' %}garage{% else %}{{ kiosk_area }}{% endif %}"
```

#### Setting up a Kiosk Satellite tablet

The app puts a small `window.kioskSatellite` object on the page it shows. It exists
only inside the Kiosk Satellite app, not in a desktop browser and not in the Home
Assistant companion app. The card asks it for the tablet's **Device name**, finds the
device Home Assistant made for that tablet, and reads the device's area. So on each
tablet:

1. **Give it a Device name of its own** in Kiosk Satellite (Settings &rarr; Device). It
   has to be unique among your kiosks, because that name is how the card finds the
   tablet. Left empty, the tablet has no identity and the kiosk variables stay empty.
2. **Turn on ESPHome** (Settings &rarr; ESPHome &rarr; **Enable ESPHome**) and add the
   device in Home Assistant when it is discovered, if you have not already.
3. **Give that device an area** in Home Assistant: open the device, click the pencil
   and pick its **Area**. Then reload the page on the tablet.

Voila! The tablet opens the map on its own room. Renaming the device in Home Assistant
is fine; it still matches. If two tablets ever end up with the same Device name, turn
on **Remote management** with a password, and **Use HTTPS** off, on them (Settings
&rarr; Device &rarr; Remote Administration), and the card tells them apart by IP
address.

In the editor it is **Interaction &rarr; Default Selection** and **Return to Default
After**, right under **Tap a Room to Select It**. Leave both empty to keep it off.

---

## Lights on the plan

### Max lumens

Bulbs tell you what they put out. Tell the card, and the light it paints on your
plan matches: open a light in the editor's entity list and set **Max lumens**.

The default is **800**, which is what a standard smart bulb emits, so a card that
never sets one looks exactly as it did before. There is no upper limit &mdash;
floodlights are fine.

A brighter fixture gets **both** a stronger pool and a slightly wider one, and a
dimmer one the reverse. The two are balanced so the plan receives about as much
light as the bulb actually emits: doubling the lumens roughly doubles the light on
the plan rather than quadrupling it. Over a 16&times; range of bulbs, the pool's radius
moves about 2.5&times;.

That balance holds up to roughly **1600 lm** at the default glow intensity, which is
where the pool hits full opacity. Anything brighter keeps widening but stops getting
brighter &mdash; there is simply no headroom left to give it.

It combines with the light's current brightness rather than replacing it, so a
dimmed 3000 lm bulb still outshines a dimmed 800 lm one. It also applies with
`scale_with_brightness` off, since lumens are a property of the fixture and not of
its current level.

```yaml
entities:
  - entity: light.ceiling
    lumens: 1600
  - entity: light.bedside_lamp
    lumens: 450
```

### Uncropped plans

```yaml
background_image:
  url: "/local/floorplan.png"
```

That is the entire configuration for a floor plan. The canvas measures the image
and adopts its aspect ratio, so the plan fills the canvas **exactly** &mdash; never
cropped, never letterboxed, never squashed &mdash; and a light placed over the sofa on
your desktop is still over the sofa on your phone.

Three keys are new here:

| Key | Default | Meaning |
|-----|---------|---------|
| `auto_aspect` | `true` | Canvas takes the image's intrinsic aspect ratio (overridden only by `aspect_ratio`) |
| `fit` | `contain` | `contain`, `cover` (crops), `stretch` (or `fill`, distorts), `native` (or `auto`, the image's own pixel size) |
| `rendering` | `auto` | CSS `image-rendering` &mdash; use `pixelated` or `crisp-edges` for hand-drawn or low-resolution plans |

Auto-aspect steps aside the moment you pin the geometry yourself:

```yaml
background_image:
  url: "/local/floorplan.png"
  auto_aspect: false
canvas_height: 520
```

`canvas_height` does **not** override auto-aspect. It is the fallback for when
there is no plan image, or the image fails to load.

> **Coming from the original card:** if you previously matched `aspect_ratio` to
> your image by hand, nothing changes. If you did not, your canvas now takes the
> plan's ratio rather than a fixed height, so the whole plan becomes visible and
> your light positions land on the plan features their percentages always referred
> to &mdash; under the old `cover` default the plan was cropped, so they didn't. Set
> `auto_aspect: false` and `fit: cover` to keep the previous look exactly.

---

## Per-light settings, in one place

My cards had grown a block per setting. Everything the card knew about one light was
spread across the top level of the YAML, one map per setting, each keyed by the
light's id. A light with a position, a turned icon, its own glow, its own colours and a
lumens figure turned up in six different places, and none of them was next to the
light. To find out what one lamp was set to, I had to read the whole card.

So a light can now carry its settings under its own entry in `entities:`, the way
Home Assistant's entities card does it:

```yaml
entities:
  - entity: light.hall
    position: {x: 40, y: 20}
    icon_rotation: 180
    glow:
      shape: bar
      enabled: true
      intensity: 0.3
    color:
      state_on: '#0000FF'
      state_off: '#000099'
    lumens: 2850
  - light.kitchen        # a light with no settings stays a plain id
```

That is exactly the same card as this one, written the old way:

```yaml
entities:
  - light.hall
  - light.kitchen
positions:
  light.hall: {x: 40, y: 20}
icon_rotation_overrides:
  light.hall: 180
glow_overrides:
  light.hall:
    shape: bar
    enabled: true
    intensity: 0.3
color_overrides:
  light.hall:
    state_on: '#0000FF'
    state_off: '#000099'
lumens_overrides:
  light.hall: 2850
```

Each key under a light holds exactly what the old map held for that light, so no value
changes shape. The editor writes them in the order of this table:

| Under the light | The old top-level map | What it holds |
|---|---|---|
| `position` | `positions` | `{x, y}`, in percent of the plan |
| `size` | `size_overrides` | Marker size in px |
| `label` | `label_overrides` | The name shown on the plan |
| `icon_only` | `icon_only_overrides` | `true` to show just the icon |
| `icon_rotation` | `icon_rotation_overrides` | Icon rotation in degrees |
| `icon_mirror` | `icon_mirror_overrides` | `none`, `horizontal`, `vertical` or `both` |
| `glow` | `glow_overrides` | This light's own glow settings (`enabled`, `shape`, `intensity`, ...) |
| `color` | `color_overrides` | A colour for when it is on, or `{state_on, state_off}` |
| `lumens` | `lumens_overrides` | Maximum output in lumens &mdash; see [Max lumens](#max-lumens) |
| `group_exempt` | `group_exempt_overrides` | `true` keeps it out of group selection &mdash; see [that section](#not-affected-by-group-selection) |
| `style` | `style_overrides` | CSS for this light's marker (**Custom CSS** in the editor) |

A few things worth knowing:

- **The old maps keep working.** A card written the old way renders exactly as it did,
  and you can mix the two: some lights with their settings under them, others still in
  the maps.
- **The light's own entry wins.** If a light has the same setting in both places, the
  one under the light is used. A key you leave empty (`label:` with nothing after it)
  still counts, so it hides what the old map says for that light. The editor's next
  save drops the old map's value for that light, since it was doing nothing.
- **A light's `glow` is not the card's `glow`.** The top-level `glow:` block still says
  what every light emits. The `glow:` under a light is that light's override, what
  `glow_overrides` used to hold.
- **`name:` and `icon:` do nothing here.** The entities card uses them; this card does
  not, so use `label` for the name. The card ignores keys it does not know, and the
  editor keeps them when it saves.
- **Every entry needs `entity:`.** An entry without it (`entity_id:` by mistake, say)
  names no light, so nothing shows up on the plan for it. The editor still keeps it
  when it saves, moved to the end of the list, so you can find it and fix the key.

### The visual editor saves this form

The card editor now always writes per-light settings under the lights. Change anything
in the visual editor and save, and the card's YAML is rewritten in the grouped form:
each light's settings move under its entry, and map blocks left empty, like
`size_overrides: {}`, disappear. Nothing is dropped. A setting for a light that is not
in `entities:` (left behind when a light was removed by hand, say) stays in its old
map, and if a card lists the same light twice, its settings go on the first one. An
entry with no `entity:` is kept too, at the end of the list. Saving a second time
changes nothing more.

Opening the editor and cancelling leaves your YAML alone, and YAML you type yourself,
in either form, is saved exactly as you typed it.

> **Keep a copy of your YAML if you might roll back.** v1.58.0 and older, and the
> upstream card, cannot read the grouped form. On v1.58.0 a light written as
> `entity: ...` simply disappears from the plan, settings and all. Before your first
> save in the visual editor, open the card, choose **Show code editor** and copy what
> is there.
>
> **Reload every device first.** The dashboard's config is shared, but each browser
> keeps its own copy of the card. Before that first save, reload every device that
> shows this dashboard, wall tablets included, and check that the browser console says
> `v1.59.0 (fork-maxi1134)` or later. A device still running v1.58.0 or older loses the
> grouped lights until it reloads.

---

## Options this fork adds

Everything else is upstream's and documented in
[its README as of `cdff763`](https://github.com/Mihonarium/hass-spatial-lights-card/blob/cdff763/README.md),
where this fork branched off, apart from the differences listed at the top of this
page. Options upstream added after that point (`undo`, `light_single_tap` and the
rest) are not in this fork.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `light_field` | map/bool | `{enabled: false}` | The light field, the card's only renderer of projected light: colours merge additively and walls cast real shadows. `true` projects every light whose `glow` does not say otherwise. See [Light Diffusion](#light-diffusion-light_field). |
| `plan_rotation` | number | `0` | Quarter turn of the whole layout: `0`, `90`, `180` or `270`, clockwise. A view setting &mdash; your coordinates are never rewritten. See [Rotating the Plan](#rotating-the-plan). |
| `color_bar_height` | number | `34` | Thickness of the four control bars, in px &mdash; the height of the three horizontal ones and the width of the brightness bar. Clamped to 12&ndash;120. |
| `script_buttons` | list | `[]` | Buttons in the controls that run a script, scene or service against the selection. See [Script buttons](#script-buttons). |
| `group_exempt` (per light) | bool | `false` | Under a light's entry in `entities:`, `true` marks it **not affected by group selection**. The old way: the `group_exempt_overrides` map. See [that section](#not-affected-by-group-selection). |
| `lumens` (per light) | number | `800` | Under a light's entry in `entities:`, its maximum output in lumens. A brighter bulb throws a stronger and slightly wider pool of light on the plan. The old way: the `lumens_overrides` map. See [Max lumens](#max-lumens). |
| `selection_mode` | string | `"box"` | How a drag on empty canvas selects: `box` is the rubber-band rectangle, `lasso` draws a freehand outline. See [Lasso](#lasso-draw-any-shape-you-like). |
| `selection_color` | list/string | `null` | Colour of the selection band, as `[r, g, b]` (a `"#rrggbb"` or `"rgb(r,g,b)"` string works too). Applies to both shapes. |
| `selection_swap_hold` | number | `0` | Hold still this many milliseconds on empty canvas before dragging, and that one drag uses the *other* shape. `0` disables it; anything else is clamped to 150&ndash;5000. |
| `room_tap` | bool | `false` | Tap the floor of a room to select its lights; hold it to add the room. See [Tap a room](#tap-a-room-to-select-it). |
| `room_dividers` | list | `[]` | Walls that only exist for rooms, to split an open-plan space. Same forms as `glow_walls`; they cast no shadow and are never drawn. Draw them in the full-size editor's **Dividers** mode. |
| `room_auto_doorways` | bool | `true` | Bridge doorway-sized gaps between facing wall ends when working out rooms. |
| `default_selection` | string/list | none | What is selected when the map opens: an area (id or name), a light, a comma list or a YAML list of those, or a Home Assistant template that renders to one (variables such as `kiosk_area`). With `room_tap` an area selects its room exactly as a tap does. See [A wall tablet that opens on its own room](#a-wall-tablet-that-opens-on-its-own-room). |
| `default_selection_idle` | number | `0` | Seconds with nobody touching the card before the selection goes back to `default_selection`. `0` never goes back; anything else is clamped to 5&ndash;86400. |

And these extend or change options the original card already had:

| Option | What this fork adds |
|---|---|
| `background_image` | `auto_aspect`, `fit` and `rendering` &mdash; see [Uncropped plans](#uncropped-plans) |
| `glow` | drawn by the light field, not one element per light; `enabled` turns projection on for the whole card; `blur` and `edge_softness` are accepted and ignored (since v1.58.0) &mdash; see [Coming from the original card's glow](#coming-from-the-original-cards-glow) |
| `glow.width` / `glow.length` | accept a `'NN%'` percentage of the canvas, not just pixels &mdash; see [Sizes](#sizes-percent-not-pixels) |
| `glow_walls` | the `points` polyline form, and `entity` / `blocks_when` for [doors](#doors--walls-that-open) |
| `entities` | an entry can also be `{entity: ..., ...}` carrying that light's own settings, instead of eleven top-level maps &mdash; see [Per-light settings](#per-light-settings-in-one-place) |
| a light's own `glow` (`glow_overrides`) | **Disable glow** as a per-light opt-out &mdash; see [that section](#disable-glow-per-light) |
| colour of a light with none of its own | white, on the marker and in its light, where upstream uses orange `#ffa500` (since v1.60.0). Fans, automations, humidifiers and old-style groups that are on keep the orange; switches, binary sensors and scenes keep their own `*_color` options |
| a light group selected with its own members | each light is commanded once: the members the selected group already reaches are left out of the call (since v1.60.0). Works for Home Assistant light groups and Zigbee2MQTT groups; a group that cannot take the change (a white-only group under a colour) does not stand in for its members, and a scene never does |

---

## Troubleshooting

Problems with the base card belong
[upstream](https://github.com/Mihonarium/hass-spatial-lights-card/issues/new), once
you have checked they happen there too: the two cards have drifted apart (see the top
of this page). These two are about things this fork added.

### Labels hard to read over the light?

They should not be &mdash; light is always painted *behind* the names and icons, and
labels carry an opaque backing so nothing can bleed through.

If you have deliberately set a translucent `theme.label_background`, that choice is
honoured as-is, so the light **will** show through it. Remove it, or give it a solid
colour, to get the opaque backing back.

### Floor plan looks blurry or soft?

Almost always, the source image is being **upscaled**. The card is as wide as its
dashboard column, and on a 2x display a full-width card renders a plan at
2000&ndash;3000 device pixels across. A 1000px-wide source has to be stretched to fill
that, and no CSS setting can invent detail that was never there.

Open the browser console &mdash; the card measures your plan and tells you exactly what
it needs:

```
[spatial-lights-card] Plan image is being upscaled 4.1x and will look soft:
source is 400x250, but this card renders it at 1640px wide
(820 CSS px x 2 device pixel ratio). Use a source at least 1640px wide...
```

What to do, in order of how much it helps:

#### 1: Use a bigger source

Export the plan at the width the warning names, or wider. An SVG floor plan is
better still &mdash; it is resolution-independent and stays sharp at any card width.

#### 2: Check what Home Assistant is actually serving

A URL like `/api/image/serve/<id>/512x512` is a *downscaled variant*. HA generates
several sizes on upload, and that path pins you to a small one. Put the
full-resolution file in `config/www/` and reference it as `/local/plan.png` instead.

#### 3: For line art, turn off smoothing

```yaml
background_image:
  url: /local/plan.png
  rendering: crisp-edges   # or: pixelated
```

This keeps edges hard rather than interpolated. It sharpens line drawings and hurts
photographs, which is why it is not the default.

#### 4: Make the card narrower

Fewer grid columns means less upscaling needed.

### Which build am I running?

The card prints its version to the browser console on load, as
`vX.Y.Z (fork-maxi1134)`, the number of the release you installed. If something looks
like it did before an update, check that first &mdash; browsers are stubborn about
cached JavaScript.

### Something else?

- [Open an issue on this fork](https://github.com/maxi1134/hass-spatial-lights-card/issues/new)
  for anything on this page.
- [Open one upstream](https://github.com/Mihonarium/hass-spatial-lights-card/issues/new)
  if it reproduces on the original card too.
