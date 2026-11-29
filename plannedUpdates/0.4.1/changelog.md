# AssetViewer 0.4.1

> **Status: SHIPPED (2026-10-10)** — patch release on top of 0.4.0; owner confirmed
> Traverse works in the final build.
> Traverse (UE-style fly camera, NAV-2) input fixes.

## Goal

Make the Traverse camera match the Unreal Editor viewport contract the 0.4.0 plan
specified (NAV-2). In 0.4.0 Traverse shipped with a camera that never rotated and
with most mouse drags inverted, so RMB look appeared dead, WASD moved in a direction
the screen did not show, and LMB / pans / Alt chords behaved inconsistently.

All signs below were re-verified against the UE 5.8.2 engine source installed on
this machine (`<UE 5.8 install>\Engine\Source\…`).

## Root causes

1. **The camera's orientation was never written.** `TraverseController` mutated the
   shared `traversePose` (yaw/pitch) but nothing applied it to `camera` — OrbitControls
   is the only thing that orients the camera, and it is (correctly) not updated in
   Traverse. Every look/turn was invisible while movement used the hidden heading.
2. **UE's mouse-Y axis is up-positive; the browser's is down-positive.** UE builds
   `MouseDelta.Y -= CursorDelta.Y` (`Runtime/Engine/Private/Slate/SceneViewport.cpp:931`),
   so the plan's `pitch += Δy · 0.2°` is in UE's convention. 0.4.0 applied it to raw
   `PointerEvent.movementY`, inverting every vertical drag.
3. **Pans and Alt chords were modelled as "grab the world"** (or the opposite yaw
   sense), whereas UE moves the camera with the mouse.

## Fixes

<!-- Each fix is appended as it lands. -->

### FIX-1 — Traverse now rotates the camera (root cause 1)

- `traverseController.ts`: new private `applyPose()` aims the camera along
  `traverseForward(yaw, pitch)` via `camera.lookAt(position + forward)`. It runs at the
  end of every active `update()` (including idle frames — the old early return on a
  resting velocity was restructured so it no longer skips orientation) and once in
  `enable()`, so the orbit → traverse handoff is oriented immediately.
- Fixes, as reported: RMB look "not working at all"; WASD / arrows moving in a direction
  the screen did not show (felt inverted); LMB turn invisible; camera "pointing wrong"
  after `F` / Reset / gamepad look in Traverse; the view jumping on the switch back to Orbit.
- NAV-1 guarantee kept: an idle frame re-applies the same orientation and does not move
  the camera; Orbit remains the sole caller of `controls.update()`.
- Tests: new `tests/traverseController.test.ts` — idle frame orients along the pose, a
  pose change is visible next frame, an inactive controller never touches the camera.
  (All three fail on 0.4.0.)

### FIX-2 — Vertical mouse axis: RMB look and LMB move (root cause 2)

- `traverseMath.lookDelta`: `pitch = -dy · sens` — drag **up looks up** (UE default,
  `bInvertMouseLookYAxis=False`). 0.4.0 had drag-down-looks-up.
- `traverseMath.planarMove`: drag **up moves forward**, drag down backward
  (UE `EditorViewportClient.cpp:5599-5607`). 0.4.0 had it reversed.
- Yaw (drag right turns right) was already correct and is unchanged.
- Alt+LMB orbit's vertical axis is covered by FIX-4 (it no longer uses `lookDelta`).
- Gamepad look/move signs were audited and were already correct (stick up looks up /
  moves forward); they were invisible only because of FIX-1.
- Tests: `tests/traverseMath.test.ts` — the `lookDelta` and planar-move direction tests
  had encoded the inverted behaviour; rewritten to the UE contract. UE 5.8's own
  interactive-tools path confirms the browser-space form directly
  (`ViewportViewAngleInteraction.cpp`: `Pitch = -MouseDeltaY`;
  `ViewportMoveYawInteraction.cpp`: forward `= -MouseDeltaY`).

### FIX-3 — Pans move the camera with the mouse (root cause 3)

- `traverseMath.pan`: the camera now moves **with** the drag — right = right, up = up —
  for both the camera-relative and the world-vertical variant (UE 5.8
  `ViewportPanInteraction.cpp` `PanCamera`, `bInvertMiddleMousePan=False`). 0.4.0 inverted
  both axes ("grab the world").
- Alt+MMB focus pan is now **camera-relative** (was world-vertical): UE 5.8 forces
  camera-relative whenever Alt is held ("Alt should always make the pan relative to the
  camera"). MMB stays camera-relative, LMB+RMB stays world-vertical
  (`bWorldSpaceVerticalPan=False` default).
- Tests: the pan direction / under-pitch / world-vertical tests rewritten to the UE
  contract (and now cover both variants plus the view-up Z drift under pitch).

### FIX-4 — Alt+LMB orbit and Alt+RMB dolly directions (root causes 2 + 3)

- New `traverseMath.orbitDelta(dx, dy, sens)` feeds `orbitAround` (the controller's orbit
  case no longer reuses `lookDelta`). Drag right swings the camera **right** around the
  focus; drag up pitches the view up (camera swings below). UE's default orbit branch
  (`bOrbitCameraAroundSelection=False`, `EditorViewportClient.cpp` `InputAxisForOrbit`)
  applies `-Rot.Yaw`, the opposite yaw sense to RMB look — 0.4.0 used the look sense
  (horizontal reversed) and the inverted look pitch (vertical reversed).
- `traverseMath.focusDollyStep(distance, dx, dy)` — signature gained `dx`. Drag **right
  or down zooms in**, left or up zooms out, matching UE 5.8
  `ViewportDollyInteraction.cpp` (`dx + dy`, `bInvertRightMouseDollyYAxis=False`). 0.4.0
  used `dy` only, with drag-up-zooms-in. The step is now exponential
  (`distance · e^(−(dx+dy)·k)`): it can never reach or cross the focus, and an equal
  in/out drag returns exactly to the start (the old linear factor could collapse to the
  1e-4 floor on a large drag and then take ages to back out).
- Tests: new `orbitDelta` direction test; focus-dolly test rewritten (four directions,
  floor, reversibility).

### FIX-5 — Mouse-button chords are tracked (found during the fix pass) — *superseded by FIX-7*

> The mechanism below (re-syncing from `pointermove`'s `buttons`) shipped in the first
> 0.4.1 build and **broke every drag on real hardware** — see FIX-7. The chord goal stands;
> FIX-7 reimplements it on mousedown/mouseup.

- A mouse is **one** pointer: pressing or releasing a second button while another is held
  fires `pointermove` with a new `buttons` mask — never `pointerdown`/`pointerup` (Pointer
  Events "chorded button interactions"). 0.4.0 keyed its state on per-press
  `pointerdown`/`pointerup` only, so **LMB+RMB world pan could never activate**, and changing
  buttons mid-drag left the controller in the wrong drag kind.
- `traverseController.ts`: `PointerState` now stores the held mask (`buttons`, in
  `PointerEvent.buttons` bits) plus the first-pressed button. `onPointerMove` re-syncs the
  mask before computing deltas; a move reporting `buttons === 0` is treated as a missed
  pointerup (released outside the window). `deriveKind` reads the mask: L+R → world pan;
  otherwise the first-pressed button, or the one still held if it was released out of a
  chord. Kind transitions go through one `syncKind()` (focus pick on entering an Alt
  kind, pointer-lock release when nothing is held).

### FIX-6 — Locked-pointer deltas counted once (found during the fix pass)

- While pointer-locked, 0.4.0 added `e.movementX` **and** every coalesced event except
  `ev === e`. Chromium's coalesced list holds separate copies (never `=== e`) and already
  sums their movement into `e`, so every locked look/drag delta was counted at least twice
  (erratic, ≥2× sensitivity). Now: sum the coalesced list alone, or use `e` when the list
  is empty — correct whichever way a browser populates the list.
- Tests (`tests/traverseController.test.ts`, FIX-5 + FIX-6): chord → world pan and back,
  first-button release fallback, missed pointerup, locked look counted once for a copied,
  split and empty coalesced list. The file is added to the strict
  `npm run typecheck:addons` gate (`tsconfig.addons.json`).

### FIX-7 — Buttons tracked from press/release events, never from moves (owner field report)

- **Report (first 0.4.1 build):** LMB and RMB "not working"; WASD works while a button is
  held *and the mouse is still*, then dies on the first mouse movement; re-clicking seems
  never to bring it back (only toggling Traverse "helps").
- **Field capture** (real mouse, shipped build, CDP event log):
  `pointerdown buttons=1` → `pointerlockchange LOCK` → `pointermove buttons=0 LOCK` →
  `pointerlockchange UNLOCK` → `pointermove buttons=1` (button still held). Identical on
  every press, LMB and RMB. Chromium's raw-input pointer-lock path
  (`requestPointerLock({ unadjustedMovement: true })`) delivers moves with **`buttons = 0`**
  while a button is held. FIX-5 read that as a missed release, dropped the drag on the first
  movement and released the lock; every re-press died the same way on its first wiggle.
  (Synthetic CDP input does not take the raw-input path, which is why the first build passed
  automated checks.) The same capture confirms FIX-6: each locked move's coalesced list is a
  copy of the event (`mv=1`, `co=[0:1]`).
- `traverseController.ts`: the per-pointer map is replaced by one held-button mask
  (`heldButtons`, `PointerEvent.buttons` bits) plus `firstButton`/`dragAlt`, fed **only** by
  press/release events — `pointerdown` + `mousedown` (canvas) press, `pointerup` + `mouseup`
  (window, capture) release, both idempotent. `mousedown`/`mouseup` fire once per button, so
  chords (LMB+RMB) are tracked without reading `buttons` at all; a release outside the
  canvas still ends the drag. `pointermove` no longer inspects `e.buttons`. `pointercancel`
  and blur/visibility clear the mask. `unadjustedMovement` pointer lock is kept (raw,
  unaccelerated deltas, as in UE).
- Tests (`tests/traverseController.test.ts`): **regression replaying the field log** (press →
  lock → move with `buttons=0` keeps the drag and applies the delta, for RMB look and LMB
  move — fails on the first 0.4.1 build); second drag after release behaves like the first;
  chord via mousedown only → world pan and back; first-button release fallback; window
  mouseup ends the drag. The old "missed pointerup on a move" test was removed with the
  behaviour.
- **In-app verification** (rebuilt app, CDP replaying the field pattern — locked moves with
  `buttons=0` — with frame hashes): RMB look turns the view · W flies while RMB stays held
  after moving · a second RMB drag looks and S flies · LMB drag moves the camera · D with no
  button held does not fly. All pass.

### Housekeeping

- Version → **0.4.1** in `package.json` and the `package-lock.json` root (the lockfile root
  was stale at 0.3.3 through the 0.4.0 release).
- `traverseController.ts` header binding table updated with the corrected directions and
  the browser-vs-UE mouse-Y note.
- `plannedUpdates/0.4.0/plan.md` — erratum added under the NAV-2 binding table (shipped
  plan otherwise left as the historical record).

## Not changed (audited, correct)

W/S/A/D/arrows/E/Q vectors and the button-held gating, the damped-velocity model, wheel
speed steps and wheel dolly, gamepad mapping signs, the orbit ↔ traverse handoff math.
Gamepad left-stick forward stays horizontal-only (ignores pitch) as in 0.4.0 — a feel
question, not a bug, left for an owner decision.

## Verification

- `npm test` — 370/370 pass (360 before; +9 controller tests, +1 `orbitDelta` test; the
  pre-existing tests that encoded the inverted directions were rewritten, not deleted).
- `npm run typecheck:addons` — clean. `npm run build` — succeeds.
- **Release build (2026-10-10 19:57–19:58, final source incl. FIX-7):** after 370/370 tests
  and a clean `typecheck:addons`, `npm run build:portable` → `release/AssetViewer 0.4.1.exe`
  (90.8 MB) and `npm run build:nsis` → `release/AssetViewer Setup 0.4.1.exe` (104.5 MB) +
  `.blockmap`. Bundle check: the Traverse chunk wires `mousedown`/`mouseup` and contains no
  FIX-5 `buttons&7` sync. Replaces both earlier 0.4.1 builds (the first had the FIX-5
  regression; the 18:36/18:40 interim build had FIX-7 but predates the final comment edit).
  Unsigned, as in previous releases.
- **Owner confirmation (2026-10-10):** after the FIX-7 build — "It works!" — RMB look, LMB
  move, and button-held WASD while moving the mouse (the reported failures) all behave.
- **Full binding matrix — not individually reported; re-check opportunistically:**
  RMB look (up looks up) · RMB+WASD/arrows/E/Q fly where the screen faces · LMB drag
  (up = forward, sideways = turn) · MMB pan and LMB+RMB pan follow the mouse · chord
  in/out mid-drag (RMB → +LMB → release LMB) · Alt+LMB orbit · Alt+RMB dolly · Alt+MMB
  pan · wheel dolly / wheel+button speed hint · `F` and Reset in Traverse keep the view
  pointing at the model · Traverse → Orbit → Traverse has no view jump · look sensitivity
  under pointer lock feels like 0.2°/px (not doubled) · alt-tab leaves nothing stuck.
  The original "LMB only works if arrows weren't used" report traced to FIX-1 + FIX-7.

## Lessons

- **Never read button state from move events while pointer-locked.** Chromium's
  `unadjustedMovement` (raw-input) lock reports `buttons = 0` on moves; track buttons from
  press/release events.
- **Synthetic CDP input is not real input.** It skips the raw-input path, so the FIX-5
  regression passed automated in-app checks. For input bugs, capture a real-hardware event
  log (CDP logger in the running app) before and after the fix.
- **Transcribe engine conventions, not just formulas.** UE's mouse-Y is up-positive; the
  0.4.0 table's `pitch += Δy` was correct for UE and wrong for the browser.
