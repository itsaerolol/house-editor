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

### Phase 2: model and geometry
- Walls: per-end heights (`heightEnd`), top profiles (`topProfile`, gable peaks, raked and clipped tops), exterior cladding bands (`cladding`, e.g. brick wainscot under board and batten; bands meet at mitred corners). New column builder: every piece a trapezoid; handles profiles, bands, plinth, plan cut, mitres and arches. Wall card: end height, gable peak, wainscot band.
- Ceilings: flat, gable vault (ridge axis, pitch, optional flat top, optional inside span), shed, tray, follow roof. Walls fill up to them automatically, so gable ends form without manual profiles. Room card: ceiling shape.
- Stairs: straight, L, U and switchback. Editor stairs cut the floor above automatically where headroom runs out (slab, room floor and walk physics). 2D Stair tool sizes risers to the floor height.
- Roofs: convex polygon roofs with per-edge eave or gable, pitch and overhang. Faces are the lower envelope of the eave planes; overlapping roofs clip each other, so cross gables meet in valleys and dormers cut their host. Fascia, boxed soffits, rake boards, gable ends flush with the outer wall face, dormer cheek walls. 2D Roof tool (rectangles get a gable, other shapes a hip), roof card with per-edge toggles and "Dormer on". Old rectangle roofs keep their builder; an edge that runs into a taller part of the house no longer overhangs into it.
- Openings: arched heads (wall cut follows the arc), door transoms, louvered vents, 2 to 4 panel sliders, multi-bay garage doors, cased openings at any sill.
- File format v2: feet, plan x east / y north, z up, openings nested in walls, wall faces named left and right. v1 files open and migrate. Meters stay inside the engine.
- Floor tool: draw a slab outline.
- Interior ray check (`tests/interiorRays.test.ts`): rays from every room fail on roofing, siding, sky or a back face. Starter: no roof, siding or sky hits; two known back-face quirks (slab edge in a double-height window, one jamb at a junction).
- Tests: 99.

### Phase 5: export and import
- Export dialog: floor plan of the active level as SVG, PNG or PDF (print window, true scale) at 1/4", 1/8" or 1/2" = 1 ft, with walls, door swings, windows, room names, areas, inside sizes, outside dimension strings, title and north arrow.
- Wall schedule CSV: every wall with level, kind, rooms on the left and right, start and end in feet (x east, y north), length, thickness, height at start, end and peak, top shape, slope (x/12) and its openings.
- 3D: GLB (meters, Y up) and SketchUp COLLADA (.dae in feet, Z up, one node per wall, room, roof or piece of furniture, textures as PNGs alongside, zipped).
- Import already covers v1 and v2 JSON and underlay images. The Floorplanner FML exporter waits on the owner (needs an Enterprise API key).
- Tests: 103.

### Phase 4: furnishing and finishes
- 2D placement: pick a piece in Decorate, the plan shows its footprint under the cursor; near a wall it pulls flat against the face and turns to face the room (Alt places freely).
- Dragging furniture on the plan snaps to walls the same way.
- Clearance: door swings that hit furniture show in red on the plan (rugs and mats pass under); placing a piece in a swing says so.
- Interior schemes (Settings, next to House style): Moody, Light and warm, Classic repaint walls, floors and ceilings by room kind; baths keep tile, garages and utility rooms are left alone, outside faces never change.
- Catalog search and categories, rotate (Q / E) and duplicate (Ctrl D), per-slot materials were already there.
- Tests: 107.

### Phase 3: reference house
- `tests/reference/buildReference.ts` rebuilds "Brick Farmhouse 3D" with the editor's own actions only: wall chains, wall card edits, openings, room names and ceilings, the floor tool, the stair tool and the roof tool. Sources: the owner's wall schedule (`tests/reference/walls.csv`) and the artifact's plan data (`tests/reference/house.json`). 157 wall pieces, 68 openings, 33 rooms, 21 roofs, 2 levels.
- `reference/brick-farmhouse.json` is the result as a v2 file (Home, Import). Screenshots in `docs/phase3/`.
- Passing (`tests/reference.test.ts`, 20 tests):
  - Builds with no errors; every scheduled wall length within 6 in; v2 round trip.
  - Inside sizes within 1/4 in: game room, bedrooms 2 to 4, foyer, office, utility, primary suite, garage 24'-0" x 33'-3", bonus room 15'-0" x 33'-0", loft 12'-6" x 14'-4".
  - Heights: game room 10' to 13'-10 3/4" at 6/12, primary suite to 14'-3 1/2", foyer 14' to 16'-9", bonus knee 4'-1 3/4" at 12/12 to a 9' flat, loft 5'-2 3/4" at 11.3/12 to 9', garage 9' from a slab 4" down. Gable end walls fill to the scheduled peaks.
  - Roof: main gable, wing gables, cross gables, two front dormers, shed dormer, portico gable with arch, porch roofs. Top-down cover is complete and a side-on scan from all four sides sees only roofing, siding, brick and trim above the plate.
  - Walk: climbs and descends the stair, stops at walls and closed doors.
  - Interior ray check: no room sees roofing, siding, brick, sky or a back face.
- Not passing:
  - Kitchen 21'-2" x 16'-0", family room 22'-9" x 21'-0", dining, pantry and family foyer labels. They are zones of one open space (1,324 sf) with no wall between them, so there is no face-to-face size to measure. Family room reads 21'-0" north to south.
  - Holiday closet 3/8" off, two closets 5/16" and 3/8" off.
- Differences from the schedule: outside walls are drawn on the stud line at stud thickness (cladding is a finish, not thickness); U20 and U21 are skipped as the schedule says; the upper hall and dormer bay run on under the bonus slope with header walls (U07, U08, U12, U13 headers).
- Engine changes this needed:
  - Openings: `headRake` (a head that slopes along the wall) and a bare `open` door style with no casing. Validation follows the rake.
  - Wall builder: a raked head under a raked top keeps the wedge of wall between them.
  - Roofs: per-edge `lift` (an eave that starts above the plate); gable ends now stand on any lower roof instead of being dropped, so cross gables and stacked gables close; dormers cut their host only along their walls, so the host roof runs on under dormer overhangs.
  - `siding-white` material. Garage door sills may sit below the floor as far as the wall does. Wall card edits that do not move a wall skip the length check.
- Tests: 130.

### Room dividers
- New wall kind `divider`: a line that splits a room in two (its own name, size, area, floor and ceiling) and builds nothing. Walk mode, collisions, wall joints, wall fill, finishes and the wall schedule ignore it; dividers never cut the walls they touch.
- 2D: the Wall tool has Wall | Divider. Dividers draw as a dashed line with a 44 pt hit area; select, drag and delete like walls. The card shows length, name and "Make it a wall"; the Kind menu has "Room divider". Printed plans show them dashed.
- Room outlines step where a wall runs straight on into one of another thickness, instead of throwing the corner across the room.
- Reference house: 7 dividers on the main level (bedroom hall, back hall, family room east and north, kitchen south and north, family foyer). The upper dormer bay and hall dividers are now real dividers.
  - Family room: 22'-9" x 21'-0", tape and room card.
  - Kitchen: 16'-0" deep; the pantry wall run from the M54 corner to M57 is 21'-1 11/16" (5/16" short of the label; the source corners put it there).
  - Pantry, measured along its walls: 21'-1 3/4" x 7'-0" to 7'-3".
  - Dining 16'-10" x 18'-2" and family foyer 5'-9" x 21'-8" do not match their labels (14'-0" x 21'-0", 5'-8" x 16'-5"); those labels overlap the kitchen.
- Tests: 138.

### Release v5
- Brick Farmhouse ships with the app. It is added to Home once per device and never replaces the open house. Deleting it sticks.
- Fixed: opening an off-centre house from Home aimed the camera at the origin.
- Home card pictures skip room dividers.
- Service worker cache `farmhouse-v5`.
- Checked: houses saved by the previous version survive the upgrade. The old version cannot open the library after the new one has run, so rolling back would hide saved houses until rolled forward.
- Tests: 141.

