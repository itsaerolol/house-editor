# Changelog

## Unreleased (branch `floorplanner`)

### Phase 0: source
- Real source is the `source` branch of `itsaerolol/house-editor` (this folder). No bundle rebuild needed.
- Fresh `npm run build` is byte-identical to the deployed `index.html` on `main`. Baseline reproduced.
- Section 1 inventory verified against code: 56 catalog items, schema v1, tools select/wall/place/door/window only, walk mode keys and physics present.

### Phase 1: geometry core (in progress)
- `src/geometry/vec.ts`: plan vector helpers, line and segment intersection, projection.
- `src/geometry/wallGraph.ts`: shared-corner graph, mitred wall outlines (no overlap or gap at L, T, X), auto-split at crossings with parent ranges, shared-corner move, drawn line as centre / left face / right face.
- `src/geometry/rooms.ts`: rooms from closed wall loops (dangling walls pruned), inside outline, area, inside width and depth, label point, room identity matching across edits.
- `src/geometry/snap.ts`: endpoint, midpoint, extension crossings, 15 degree rays with grid lengths, on-wall, extension, grid. Alt turns snapping off.
- `units.ts`: 1/16" formatting with reduced fractions; parses `12'-6"` and prime marks.
- 19 new tests (52 total).

### Decision
- Meters stay inside the engine (Y up, plan x/z). Feet only in the UI and the v2 file format. (Owner, 2026-11-27.)

### Phase 1: 2D plan editor (in progress)
- New **2D** button in the camera switcher (and phone camera sheet). The plan covers the 3D view; the 3D camera keeps its mode underneath, so 3D returns where it was.
- Plan draws the active level: mitred walls (exterior, interior, rail), rooms with name, area and inside dimensions, doors with swing arcs, windows, furniture footprints, ghost of the level below, grid.
- Wall tool: click-click chain with snapping (endpoints, midpoints, extension lines, 15 degree rays, walls, grid; Alt turns it off), live length and angle readout, typed length (`12'-6"` then Enter), click the first corner to close, Esc / right-click / Done to finish, Backspace or Undo point.
- Draw line as Centre, Inside face or Outside face; thickness field.
- New walls auto-split existing walls where they cross (openings move to the right piece). Whole chain is one undo step.
- Rooms detect automatically from closed loops after every wall edit (draw, move corner, inspector edits, delete). Hand-made starter rooms are never changed; the starter gets no stray rooms.
- Select a wall to get corner handles; dragging moves every wall at that corner (one undo step) and openings keep their distance from the fixed end.
- Doors and windows: click a wall to place; drag along the wall with live distances to the nearest wall faces; Flip hinge and Flip swing (3D follows the same rule via `openingOutside`).
- Outside dimension strings on all four sides with facade jogs; hovered or selected wall shows both face lengths.
- ft / m switch on the plan bar. Lengths show to 1/16".
- Touch: one finger pans, pinch zooms, tap places points, double tap frames. Hint line and view tag explain 2D.
- 7 more tests (59 total).

- Committed as `88c9b81`.

### Phase 1: rest of the editor
- Undo history survives a reload: saved per house in IndexedDB (new `history` store, DB version 2) and only restored onto the exact project it ends at (canonical fingerprint). Gesture keys are dropped on restore so new drags never merge into old steps.
- Levels: rename, floor-to-floor height (moves the levels above), add above or below (copies heights; adding under the bottom digs down), move up or down (restacks from the same base), remove (takes everything on the level, levels above drop, undo brings it back). In the Floors drawer.
- Measure tool: click two snapped points, then where the line goes. Dimension lines save with the house, are selectable, have an offset field in the card, and delete with Del.
- Underlay per level: add a PNG or JPG (large images are downscaled), default 40 px per foot, calibrate by tapping both ends of a known length and typing it (the first point stays put), opacity, turn, move, lock, hide, replace, remove. Saved in the house file.
- Drag a selected wall to move it along its normal; walls joined at both ends follow, rooms re-detect, one undo step.
- Model: optional `dimensions` and `underlays` on the project (older files stay valid), validated on import.
- Plan panels centre with `translate` so the entrance spring does not slide them sideways.
- 9 more tests (68 total).

- Committed as `a3c3ec9`.

### Phase 1: 3D mitred walls
- `geometry/wallJoints.ts`: per-face end offsets from the same corner graph as the 2D plan. L corners mitre exactly; T stems stop at the through wall's face; three or more walls ending at one point get a filled core; a wall taller than its neighbours closes its own mitre above them. Ends buried in a wall off its centre line keep the old half-thickness extension.
- `buildWall` draws each face to its own length with trapezoid caps. Walls only rebuild when their own joint changes.
- Known limit: two old walls crossing in an X without being split still overlap inside each other (new walls are auto-split).
- 5 more tests (73 total). Dollhouse mode is the existing cutaway.
