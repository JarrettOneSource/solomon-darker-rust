# GPU interface

Rust owns the visible game UI and desktop launcher. Menus, HUD, panels, social
controls, loading screens, notifications, and overlays use GPU geometry, textures,
and text. Browser/platform adapters provide input, accessibility, clipboard, files,
audio, networking, and storage.

## Composition

`crates/client/src/gpu_ui/` owns egui interaction, layout, text editing, and resource
lifetimes. Feature controllers borrow accepted models and emit typed actions.
The shared graphics renderer submits their final shapes.

One application layer order governs painting, pointer hits, modal comparison, and
controller scope. Passive backgrounds allow child controls to receive input.
World notices stay below the HUD; modal and transition layers keep their explicit
scope. The local egui integration is documented in
[its patch contract](../vendor/egui/SOLOMON-PATCH.md).

`HubGuidanceView` paints the College walk-to-talk text and UI 28 arrow between
the foreground and southern architecture, then projects the two UI 88 hints
into screen space. Its submitted geometry reserves room for the added Party
card, including the arrows' dark blink frames. `hub-guidance.cjs` exercises the
built client, camera movement, Party controls, modal suppression, acknowledgement
and saved Continue; use a native host URL with `?host=1` and `TOUCH=1` for touch.
Give each journey a fresh local host save so earlier wizards do not occupy its
movement route. Portrait touch intentionally shows the landscape prompt; await
the gameplay HUD after rotating back before sending the next movement input.

Party rejection messages keep their complete text. The card wraps at 188 pixels
with the existing medium font at 0.85 scale and reserves 22 pixels per line before
roster rows. Touch collapse hides the roster while keeping the message visible;
the complete measured card also participates in guidance avoidance. Name fitting
retains its separate row-width contract. `party-errors.cjs` checks all rejection
messages and card modes against a native host using explicit command-response
fixtures; it qualifies presentation, not host rejection policy.

For each input dispatch, resolve the active control, commit its action, and
refresh the model before processing the next event. The final layout pass paints
without replaying actions. Hidden sizing passes cannot consume focus requests.

The frame owner calls `begin_frame`, processes ordered `paint_next` input passes
with model refresh between them, and uses `paint_layout` for the final visual
pass. `finish_frame` completes managed texture uploads and retirements even when
a controller returns an error. Returning to the editor stops later queued input
and gameplay work in that frame while still completing resource cleanup.

Painting and input share the same transformed viewport. Inverse-transform the
browser viewport before clipping a design-space Area; clipping against unscaled
CSS coordinates can discard valid controls before the layer transform. Compact
player panels reserve a 48-pixel navigation bar above their scrolling body.
Its 40-pixel buttons scale stock chrome and text from the same 69-unit body;
a 128-pixel minimum width retains at least half-size native label ink, including
Backpack and the pressed skull clearance. The toolbar scrolls horizontally when
those controls do not fit. Inventory, Skills/Boasts and every College service
share this layout, including when an open panel changes orientation.
Rendering, hit regions, and raw pointer/wheel admission use the same body clip,
and an active drag retains its owner through release or cancellation outside it.

Owned charm controls identify their displayed slot. A wizard may own two tonics,
so the charm selector is not a unique UI identity. Hover and activation resolve
the slot against accepted economy state; removal still emits the canonical charm
selector and never removes a tonic.

## Materials and resource ownership

The health meter adds a pulsing health highlight while the accepted player has Regenerate
active. The pulse clips to the current health fill and follows the meter's scale and
rotation. The Skills book's Boasts view shows the selected stock or authored Boast,
its statement, and its accepted progress: gold for active, green for achieved, red
for failed. Escape returns to Skills. These are shared native/browser UI enhancements;
they do not change retail gameplay, mana reservation, or Boast success rules.

The shared material applies saturation and brightness in sRGB on straight color,
clamping each operation before blend premultiplication and preserving alpha.
Brightness may exceed one, which a byte tint alone cannot express. Saturation uses
the .213/.715/.072 luminance matrix. `UiFrame::filtered_color` gives vector text
and outlines the same operation as stock images and bitmap text.

Stock item art retains every authored Inventory record. The gameplay belt,
Inventory and its companion panels, and the mobile preview share the presentation
tint and equipment-transform rules in `sim::hud`. Garment colors come from the
item, then its recipe, then the wizard element; an absent tint lane leaves that
texture layer white. Each layer multiplies its original RGB and preserves alpha.
The HUD's item projection contains this art without copying Sack contents or
inventory ownership. Equipment and quick-set activation remain session commands.

Sprite shadows sample the selected atlas record's alpha and treat pixels outside
its bounds as transparent. Neighboring records must not bleed into the blur.
Shadow offsets and Gaussian sigma use design coordinates independently of the
sprite's own scale. Group opacity applies after source/shadow composition.

`UiFrame::paint_group` captures a complete group's GPU geometry, including shaped
text, into reusable targets. Child effects compose before parent effects. Clipping
happens after filtering so off-clip pixels can contribute to a visible shadow.
The renderer restores framebuffer, projection, blend, and sampling state after
the group. Targets are reused by nesting depth and destroyed with their owner.

Inventory and all four College service companions submit one native Unforge
paint operation. It scrolls UI77 twice through the UI76 multiply mask in an
owned 256-square target, then paints that target before pulsing UI75. The phase
comes from application time, including while the world is paused; panel reveal
and the stage transform move both layers together. This capture alone requests
native integer pixel centers and native per-channel alpha. Enclosing UI groups
retain their ordinary SourceOver contract. The GPU UI painter retains and retires
the target; the three source records borrow the existing UI atlas.

Outer and inner box shadows use opaque geometry as their caster, rather than the
visible image's alpha. An outer shadow removes the original interior; an inner
shadow remains inside it. Spread expands the caster while retaining the original
interior for removal. Text/box-shadow blur radius is twice Gaussian sigma; the
drop-shadow operation takes sigma directly. Large shadows use dense separable
passes to avoid undersampled edges.

An authored icon can request nearest-neighbor sampling without changing its
borrowed world texture. The renderer selects a per-draw sampler and restores it
afterward; the texture keeps its owner, upload lifetime, and filtering parameters.
Material batch keys include sampler choice.

These contracts are exercised by `gpu-color-filter.cjs`, `gpu-composition.cjs`,
and the graphics crate's `composition_probe` example. Composed feature checks
still need to verify the controller's chosen material and actual appearance.

## Input contract

- Hit testing uses the same translation, scale, clipping, and authored shape as
  painting, including rotated touch controls.
- Cancellation clears pointer/click/drag ownership without activation.
- A held stationary press activates on release; an outside release does not.
- Browser click detail supplies multi-click provenance where the control needs it.
- Keyboard/controller focus tracks control identity and content kind across
  speech, choices, selectors, and modal replacement.
- Tab can enter GPU focus after touch without escaping to browser chrome.
- Fullscreen entry runs synchronously inside trusted input, with one activation
  per pointer, keyboard, or controller action.
- Binding capture consumes its terminating event before another surface can use it.
- All three eight-slot belt banks share the simulation's slot bound.
- Modal UI seals local gameplay input while preserving the owning world's pause rules.

The canvas declares its touch-action policy before a gesture starts; cancelling
pointer callbacks alone cannot prevent browser pan/zoom from taking the stream.
Blur and genuine touch cancellation clear held movement and the painted joystick.
Controller Back and physical Escape reach the same typed panel action once.
After that action changes a surface, the next dispatch recomputes input ownership.

Coarse portrait devices show rotate-to-landscape guidance for native game stages.
Dark Cloud remains portrait-admitted. Responsive checks must exercise that rule,
then rotate for gameplay, rather than bypassing admission to test hidden controls.

## Text and accessibility

The browser startup status uses text rasterized at the canvas's physical display
resolution. College conversation headings, speech, choices and embedded selectors
use the registered Alegreya outline faces, retaining the authored line breaks,
baseline spacing, emphasis and scroll clock. These readable surfaces do not enlarge
the stock bitmap font. Their rasterization follows both device density and UI scale.

Stock bitmap fonts retain their authored metrics and glyph order. Licensed/system
fonts use complete shaped runs, including kerning, combining marks, Arabic joins,
and emoji clusters. Painting, caret movement, selection, wrapping, composition,
and clipping use the same layout.

Stock menu-font buttons fit complete glyph ink between the visible `UI.54`
skulls. The shared label kernel uses the source cap's measured nontransparent
edge in the label's vertical band and reserves the six-unit press displacement.
It scales an overlong label uniformly around the button centre and keeps that
size while pressed; short labels, chrome, hit rectangles and accessible names
retain their authored values. Menus, social controls and player panels consume
the same fit. This is adaptive client presentation for bounded controls, including
Party's `LEAVE COLLEGE`, rather than a retail Party feature.
Chrome scale and nominal text scale remain separate for compact player-panel
buttons whose authored font is larger than their chrome scale.
Raw notice actions, skill-book results and Sack Rename pass their existing text
specification through the same fit, preserving their explicit baselines. This
also keeps narrow `UNFORGE` and `CANCEL` notice labels between their skulls.

Platform adapters provide native composition, clipboard access, and file dialogs.
Native accessibility uses AccessKit and the operating system's accessibility tree.
Loading exposes a status node for the transition's lifetime, including its artwork
delay, so assistive clients can distinguish pending admission from ready gameplay.
Text ranges, bidirectional character bounds and UTF-16 selection come from the
same editor layout. OS edits and selection requests enter the normal editing
model, including read-only policy and undo history.
Settings sliders expose their numeric value, bounds and step. Native adjustment
requests update the same bounded setting used by pointer and keyboard input.
Browser announcements use `ariaNotify` when available or one marked, nonvisual
text-only live region. Native text shaping and composition use Parley and winit;
browser text uses its native font and composition APIs.

GPU textures for shaped text belong to the current egui context. Retired runs
release through that context's managed resource lifetime.
Overlapping native windows share one retained font system; discarding a failed
game load cannot retire the launcher's font resources.

The browser font adapter measures complete joined/bidirectional runs with a hidden,
noninteractive SVG text probe, attached only for synchronous measurement and removed
on success or failure. An unattached canvas rasterizes text-only GPU tiles. The
editor uses those measurements for weak carets, disjoint selections, composition
underlines, and wrapping. Grapheme and line-break rules prevent splitting an emoji
cluster or joining sequence. Native clipboard operations observe the current
accepted text and UTF-16 selection immediately, including between draw frames.

Announcements carry the identity of their status owner or accepted event. Compare
that owner's text with the previous foreground frame: unchanged text stays quiet,
while a new event with identical words still announces. Preserve producer order
and publish a changed batch together so the fallback live region does not overwrite
earlier messages. A message that leaves and later returns can announce again.
Browser announcement delivery does not by itself verify hardware screen-reader audio.

## Accepted feedback and world notices

`WorldNotifications` consumes accepted local loot, rank-book, overload, charm-loss
and Cheat Death events. Charm loss shows `CHARM EFFECT LOST!`: the accepted event
groups Reverie and Serendipity without identifying which effect ended. It does
not infer a loss from current flags or remove an owned charm. Each lane retains
its own cursor and source key; equal numeric
IDs from different lanes are distinct events. Restore seeds cursors after retained
receipts. Repeated display frames cannot replay them. Player/world changes, tick
rewind, Game Over, and return to loadout reset the presentation and its baselines.

One integer-tick clock owns rise, fade, insertion pressure, and active Gold merging.
Visibility can hide pixels while cursors and clocks continue to follow accepted
state. Text is centered in the gameplay viewport, clipped below native Y 50, with
baseline `50 + 17 + round(offset)` and a two-unit downward shadow. Glyph scale and
viewport/UI scale retain their separate roles. Boneyard notices sit below its HUD;
College book notices have their own application layer.

The rank-book modal and floating text independently consume the accepted economy
receipt. A rank award closes Inventory and holds input/pause until OKAY or Escape.
A choice book opens its offer; a rank outcome without an eligible skill does not
open a confirmation. Stale, rejected, duplicate, and restored receipts do not reopen
the result. Session/world changes and terminal transitions retire its sound and UI.

## Startup and transitions

The browser's separate Rust loader renders the splash while resources load. Progress counts
completed images, fonts, and audio. It hands off only after account/save admission
and the first complete game frame; retired loader draws stop.

Resource construction and saved-state admission are sequential phases. Large
session records are heap-owned at parsing boundaries to avoid overlapping
WebAssembly stack frames.

Match loading has its own delay, progress, text, and input owner. Failed Create
admission releases its pending commit while retaining the draft. Cancelling a
saved-content mismatch restores the previous menu and preserves the save.
Saved Leave reports persistence before permitting acknowledgement or reload.

## Surface map

Paths below are relative to `crates/client/src/`; journeys live in
`tools/browser-smoke/`.

| Surface | Main owner | Checks |
| --- | --- | --- |
| Splash and resource failure | `runtime_ui.rs`, separate loader crate | `startup.cjs`, `image-load-failure.cjs` |
| Title, Create, Pause, settings | `menu/` | `menus.cjs`, `menu-input.cjs`, `match-loading.cjs`, `settings-parity.cjs` |
| Desktop launch settings | `desktop/` | Packaged desktop journey |
| HUD, belt, skill selection | `hud/`, input and picker owners | `hud-input.cjs`, `gameplay-input.cjs`, belt/input unit tests |
| Inventory, Skillbook, services | `player_panels/` | `player-panels.cjs`, `hub-services.cjs` |
| Dialogue, questions, selectors | Dialogue and panel controllers | Interaction fixtures and GPU navigation tests |
| Party, chat, player cards | `social/` | `hosted-social.cjs` |
| Cloud content and sharing | `menu/cloud/` | `dark-cloud.cjs`, `mobile-sharing.cjs`, `routing-content.cjs` |
| World notices and book feedback | Notification and feedback owners | Notification and feedback lifecycle tests |
| Save/Continue and conflicts | Storage, menu, and session owners | `save-resume.cjs`, `saved-game.cjs`, packaged desktop journey |
| Viewport and touch | Shared layout and input owners | `responsive.cjs`, `hud-input.cjs` |

Additional composed journeys cover complete Tutorial progression and callouts,
controller-only dialogue and selector traversal, skill-book receipt dismissal and
reload, mobile-layout editing, authored shops/skills/minimap actions, observer
capabilities, shared pause, spectator behavior, and deployment recovery. A passing
foundation probe or title journey does not establish those feature boundaries.

The original C++ game supplies retail artwork, layout evidence, and recovered
interaction rules. Regression recordings retain their actual provenance;
[Reference data](REFERENCE-DATA.md) explains that boundary.

## Validation

Source checks verify GPU ownership and resource paths. Browser journeys use
ordinary input and read-only geometry/state observations. Review screenshots and
collect page errors, console errors, failed requests, and cleanup results.

`gpu-loader-font.cjs` checks the shipped loading screen's outline text at normal
and Retina density, after resizing, and through the completed startup handoff.
Pass the running client's address as `URL`.

`walk-to-talk.cjs` walks through College admission and into Provokatus using
keyboard movement. It checks contact activation, readable conversation and
selector text, resizing, dismissal while pressing into the NPC, and reopening
after walking away and returning.

`gpu-ui-atlas.cjs` and `gpu-mod-atlas.cjs` exercise the
actual UI and authored-frame owners. Build the client with
`--features browser-fixtures`, then pass its `wasm-bindgen --target web` output
as `CLIENT_DIR`. Their `FIXTURE_DIR` contains exact RGBA texels,
exported with the existing native PNG decoder:

```sh
cargo run -p solomon-graphics --example atlas_pixels -- target/atlas-pixels \
  web/assets/stock/UI.png web/assets/stock/Create.png web/assets/stock/Fonts.png
```

Supply `PW` with the installed Playwright module path and `OUT` with a receipt
directory. These drivers serve their own isolated loopback fixture pages. The
independent crops preserve hidden RGB and alpha bytes; a Canvas conversion is
not the source for those comparisons. `gpu-composition.cjs` separately covers
the shared submission paths, mixed-record batching and stock page records.

Use full painted glyph/card bounds for layout assertions and clipped hit bounds
for pointer targeting. Clipping must not make an overflowing title appear to fit.
Wait for the actual accepted model and released loading scope before interacting;
a background widget record alone does not prove that a control is exposed.

Expected resource cancellation needs evidence of the owning navigation, disposal,
or media suspension. A suspended resident song can resume fetching after trusted
playback; the observer requires the same loaded owner and source, later native
playback, retained future data and no media error. A truncated response or
content-length mismatch remains a failure. Mark controlled prerequisites, such as
Console-granted funds or imported inventory, separately from naturally earned
outcomes. Browser IME emulation and read-only announcement observation also retain
their actual scope.

Run cold/warm startup, delayed and failed required resources, resize, input-device
changes, modal replacement, save/Continue, and the affected feature's failure paths.
For desktop changes, inspect and exercise each affected final package.
[Release](RELEASE.md) defines publication and live acceptance separately.
