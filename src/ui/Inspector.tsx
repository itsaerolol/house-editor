import { useApp } from '../store/useApp';
import { CATALOG_BY_ID } from '../model/catalog';
import { THUMBS } from './thumbs';
import { useCompact, useTouch } from './device';
import { useSheetDrag } from './GameHud';
import { DIVIDER_THICKNESS, wallLength } from '../model/arch';
import type { Wall } from '../model/types';
import { FT, formatLength } from '../model/units';
import { useStore } from '../store/store';
import { BatchMaterial, GroupCard, QuickSelect } from './GroupCard';
import { sideFacingRoom, wallsOfRoom } from '../model/selectHelpers';
import { AngleField, Check, IntField, LengthField, MaterialSelect, TextField } from './fields';

export function Inspector() {
  const s = useApp();
  const compact = useCompact();
  const touch = useTouch();
  const sheet = useSheetDrag(() => s.select(null));
  const p = s.hist.project;
  const sel = s.selection;
  if (!sel || s.walkPalette || (touch && s.hist.project.view.mode === 'walk')) return null;
  void Empty;
  const multi = s.group.length > 1;
  return (
    <aside ref={sheet.ref as React.RefObject<HTMLElement>} className={'inspector' + (sheet.tall ? ' tall' : '')} key={multi ? 'group' : sel.kind + sel.id} aria-label="Selected object">
      {compact && (
        <div className="grabber" {...sheet.handle} aria-label="Drag down to let go">
          <i />
        </div>
      )}
      <header>
        <small>{multi ? 'multiple' : sel.kind === 'opening' ? 'door or window' : sel.kind}</small>
        {touch && (
          <button className={'pill-btn addmode' + (s.addMode ? ' on' : '')} aria-pressed={s.addMode} onClick={() => useStore.setState({ addMode: !s.addMode })}>
            {s.addMode ? 'Tap items to add' : 'Select more'}
          </button>
        )}
        <button className="orb sm" onClick={() => s.select(null)} aria-label="Deselect" title="Deselect (Esc)">
          <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </header>
      <div className="inspector-body">{multi ? <GroupCard /> : Body()}</div>
    </aside>
  );
  function Empty() {
    const counts = {
      walls: Object.keys(p.walls).length,
      openings: Object.keys(p.openings).length,
      furniture: Object.keys(p.furniture).length,
      rooms: Object.keys(p.rooms).length,
    };
    return (
      <>
        <p className="note">Nothing selected. Click an object in the view or the hierarchy.</p>
        <table className="kv">
          <tbody>
            <tr><td>Project</td><td>{p.name}</td></tr>
            <tr><td>Levels</td><td>{p.levelOrder.length}</td></tr>
            <tr><td>Rooms</td><td>{counts.rooms}</td></tr>
            <tr><td>Walls</td><td>{counts.walls}</td></tr>
            <tr><td>Doors & windows</td><td>{counts.openings}</td></tr>
            <tr><td>Furniture</td><td>{counts.furniture}</td></tr>
          </tbody>
        </table>
      </>
    );
  }
  function Body() {
    if (!sel) return null;
    const u = p.view.units;
    const actions = (
      <div className="actions">
        {['furniture', 'wall'].includes(sel.kind) && <button onClick={s.duplicateSelected}>Duplicate</button>}
        {['furniture', 'wall', 'opening'].includes(sel.kind) && <button onClick={s.toggleLock}>Lock / unlock</button>}
        {sel.kind !== 'level' && sel.kind !== 'room' && sel.kind !== 'stair' && sel.kind !== 'roof' && <button onClick={s.toggleHidden}>Hide / show</button>}
        {!['level', 'room', 'roof', 'stair', 'slab'].includes(sel.kind) && (
          <button className="danger" onClick={s.deleteSelected}>
            Delete
          </button>
        )}
      </div>
    );

    if (sel.kind === 'furniture') {
      const f = p.furniture[sel.id];
      if (!f) return null;
      const item = CATALOG_BY_ID[f.catalogId];
      const lock = !!f.locked;
      return (
        <>
          {THUMBS[f.catalogId] && (
            <div className="insp-hero">
              <img src={THUMBS[f.catalogId]} alt={item?.name ?? ''} />
            </div>
          )}
          <h4 className="insp-title">{f.name}</h4>
          <p className="note">{item?.category} · {lock ? 'locked' : 'editable'}</p>
          {!lock && (
            <div className="quick-acts" role="group" aria-label="Quick actions">
              <button onClick={() => s.rotateFurniture(f.id, f.rotationY + Math.PI / 4, 'q-rot')} aria-label="Turn left">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4" /></svg>
                Turn
              </button>
              <button onClick={() => s.rotateFurniture(f.id, f.rotationY - Math.PI / 4, 'q-rot')} aria-label="Turn right">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4" /></svg>
                Turn
              </button>
              <button onClick={s.duplicateSelected}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 9h11v11H9zM5 15H4V4h11v1" /></svg>
                Copy
              </button>
              <button className="danger" onClick={s.deleteSelected}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
                Delete
              </button>
            </div>
          )}
          {item && (['primary', 'secondary', 'accent'] as const).map((slot) =>
            item.slots[slot] ? (
              <MaterialSelect
                key={slot}
                label={item.slots[slot]!.label}
                value={f.materialOverrides[slot] ?? item.slots[slot]!.default}
                onChange={(id) => s.edit('Material', (d) => void (d.furniture[f.id].materialOverrides[slot] = id))}
              />
            ) : null,
          )}
          <details className="adv" open={!compact}>
            <summary>Exact name, size and position</summary>
          <TextField label="Name" value={f.name} onCommit={(v) => s.edit('Rename', (d) => void (d.furniture[f.id].name = v))} />
          <label className="field">
            <span>Level</span>
            <select value={f.levelId} onChange={(e) => s.edit('Move to level', (d) => void (d.furniture[f.id].levelId = e.target.value))} disabled={lock}>
              {[...p.levelOrder].sort((a, b) => p.levels[a].name.localeCompare(p.levels[b].name)).map((id) => (
                <option key={id} value={id}>{p.levels[id].name}</option>
              ))}
            </select>
          </label>
          <div className="two">
            <LengthField label="Across (u)" value={-f.position.x} onCommit={(v) => void s.moveFurniture(f.id, { x: -v, z: f.position.z }, 'num-move')} />
            <LengthField label="Depth (v)" value={f.position.z} onCommit={(v) => void s.moveFurniture(f.id, { x: f.position.x, z: v }, 'num-move')} />
          </div>
          <LengthField label="Height above floor" value={f.elevation} onCommit={(v) => void s.edit('Elevate', (d) => void (d.furniture[f.id].elevation = v), 'elev' + f.id)} />
          <AngleField label="Rotation (deg)" value={f.rotationY} onCommit={(r) => s.rotateFurniture(f.id, r, 'num-rot')} />
          <div className="two">
            <LengthField label="Width" value={f.size.w} min={0.03} onCommit={(v) => void s.resizeFurniture(f.id, { w: v }, 'num-size')} />
            <LengthField label="Depth" value={f.size.d} min={0.03} onCommit={(v) => void s.resizeFurniture(f.id, { d: v }, 'num-size')} />
          </div>
          <LengthField label="Height" value={f.size.h} min={0.02} onCommit={(v) => void s.resizeFurniture(f.id, { h: v }, 'num-size')} />
          </details>
          {actions}
        </>
      );
    }

    if (sel.kind === 'wall') {
      const w = p.walls[sel.id];
      if (!w) return null;
      const L = wallLength(w);
      const err = (r: string[]) => r;
      const setKind = (kind: Wall['kind']) =>
        s.edit('Wall kind', (d) => {
          const x = d.walls[w.id];
          x.kind = kind;
          // a divider is a hairline; a divider turned into a wall gets a normal partition thickness
          if (kind === 'divider') x.thickness = DIVIDER_THICKNESS;
          else if (x.thickness < 0.05) x.thickness = 0.125;
        });
      if (w.kind === 'divider')
        return (
          <>
            <h4 className="insp-title">{w.name ?? 'Room divider'}</h4>
            <p className="note">Divider · length {formatLength(L, u)}. Splits a room in two. Nothing is built.</p>
            <TextField label="Name" value={w.name ?? ''} onCommit={(v) => s.edit('Rename', (d) => void (d.walls[w.id].name = v || undefined))} />
            <div className="actions">
              <button onClick={() => setKind('interior')}>Make it a wall</button>
            </div>
            {actions}
          </>
        );
      return (
        <>
          <h4 className="insp-title">{w.name ?? 'Wall'}</h4>
          <p className="note">{w.kind} · length {formatLength(L, u)}</p>
          <MaterialSelect label="Side A finish" value={w.finishA} onChange={(id) => s.edit('Wall finish', (d) => void (d.walls[w.id].finishA = id))} />
          <MaterialSelect label="Side B finish" value={w.finishB} onChange={(id) => s.edit('Wall finish', (d) => void (d.walls[w.id].finishB = id))} />
          <details className="adv" open={!compact}>
            <summary>Exact name, shape and cap</summary>
          <TextField label="Name" value={w.name ?? ''} onCommit={(v) => s.edit('Rename', (d) => void (d.walls[w.id].name = v || undefined))} />
          <div className="two">
            <LengthField label="Start u" value={-w.start.x} onCommit={(v) => err(s.updateWall(w.id, { start: { x: -v, z: w.start.z } }, 'wall-pt'))} />
            <LengthField label="Start v" value={w.start.z} onCommit={(v) => err(s.updateWall(w.id, { start: { x: w.start.x, z: v } }, 'wall-pt'))} />
          </div>
          <div className="two">
            <LengthField label="End u" value={-w.end.x} onCommit={(v) => err(s.updateWall(w.id, { end: { x: -v, z: w.end.z } }, 'wall-pt'))} />
            <LengthField label="End v" value={w.end.z} onCommit={(v) => err(s.updateWall(w.id, { end: { x: w.end.x, z: v } }, 'wall-pt'))} />
          </div>
          <LengthField label="Thickness" value={w.thickness} min={0.02} onCommit={(v) => err(s.updateWall(w.id, { thickness: v }, 'wall-th'))} />
          <LengthField label={w.heightEnd != null ? 'Height at start' : 'Height (blank = level)'} value={w.height ?? p.levels[w.levelId].ceilingHeight} min={0.3} onCommit={(v) => err(s.updateWall(w.id, { height: v, topLevelId: undefined, topProfile: undefined }, 'wall-h'))} />
          <LengthField label="Height at end (same = flat)" value={w.heightEnd ?? w.height ?? p.levels[w.levelId].ceilingHeight} min={0.3} onCommit={(v) => err(s.updateWall(w.id, { heightEnd: Math.abs(v - (w.height ?? p.levels[w.levelId].ceilingHeight)) < 1e-6 ? undefined : v, topLevelId: undefined, topProfile: undefined }, 'wall-he'))} />
          <WallTopFields wallId={w.id} />
          <label className="field">
            <span>Kind</span>
            <select value={w.kind} onChange={(e) => setKind(e.target.value as Wall['kind'])}>
              <option value="exterior">Exterior</option>
              <option value="interior">Interior</option>
              <option value="rail">Rail / guard</option>
              <option value="divider">Room divider</option>
            </select>
          </label>
          <MaterialSelect label="Top cap" value={w.capMaterialId} onChange={(id) => s.edit('Wall cap', (d) => void (d.walls[w.id].capMaterialId = id))} />
          </details>
          <p className="note">{touch ? 'Tap Select below to edit many walls at once.' : 'Shift-click more walls to edit them together.'}</p>
          <QuickSelect levelId={w.levelId} />
          {actions}
        </>
      );
    }

    if (sel.kind === 'opening') {
      const o = p.openings[sel.id];
      if (!o) return null;
      const w = p.walls[o.wallId];
      const up = (patch: Record<string, unknown>, key = 'op') => s.updateOpening(o.id, patch as any, key);
      return (
        <>
          <h4>{o.name ?? (o.kind === 'door' ? 'Door' : 'Window')}</h4>
          <p className="note">Hosted on {w?.name ?? o.wallId} · wall length {w ? formatLength(wallLength(w), u) : '-'}</p>
          <LengthField label="Offset from wall start" value={o.offset} min={0} onCommit={(v) => up({ offset: v }, 'op-off')} />
          <div className="two">
            <LengthField label="Width" value={o.width} min={0.15} onCommit={(v) => up({ width: v }, 'op-w')} />
            <LengthField label="Height" value={o.height} min={0.15} onCommit={(v) => up({ height: v }, 'op-h')} />
          </div>
          <LengthField label="Sill height" value={o.sill} min={0} onCommit={(v) => up({ sill: v }, 'op-s')} />
          <LengthField label="Arch rise (0 = square head)" value={o.arch ?? 0} min={0} onCommit={(v) => up({ arch: v > 0 ? Math.min(v, o.height) : undefined }, 'op-arch')} />
          {o.kind === 'door' ? (
            <>
              <label className="field">
                <span>Style</span>
                <select value={o.style} onChange={(e) => up({ style: e.target.value as any })}>
                  {(
                    [
                      ['cased', 'Cased opening'],
                      ['open', 'Open (no trim)'],
                      ['double', 'French pair'],
                      ['garage', 'Garage'],
                      ['single', 'Single'],
                      ['sliding', 'Slider'],
                    ] as const
                  ).map(([x, l]) => (
                    <option key={x} value={x}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Hinge</span>
                <select value={o.hinge} onChange={(e) => up({ hinge: e.target.value as any })}>
                  <option value="end">End of wall</option>
                  <option value="start">Start of wall</option>
                </select>
              </label>
              {o.style !== 'garage' && o.style !== 'cased' && <LengthField label="Transom above (0 = none)" value={o.transom ?? 0} min={0} onCommit={(v) => up({ transom: v > 0 ? v : undefined }, 'op-tr')} />}
              {o.style === 'sliding' && <IntField label="Panels" value={o.panels ?? 2} min={2} max={4} onCommit={(v) => up({ panels: v })} />}
              {o.style === 'garage' && <IntField label="Bays across" value={o.panels ?? Math.max(1, Math.round(o.width / 2.7))} min={1} max={4} onCommit={(v) => up({ panels: v })} />}
              <Check label="Open (passable)" checked={o.open || o.style === 'cased'} onChange={(x) => up({ open: x })} title="Closed doors block the walkthrough" />
              <MaterialSelect label="Leaf" value={o.leafMaterialId} onChange={(id) => up({ leafMaterialId: id })} />
            </>
          ) : (
            <>
              <label className="field">
                <span>Style</span>
                <select value={o.style} onChange={(e) => up({ style: e.target.value as any })}>
                  {(
                    [
                      ['casement', 'Casement'],
                      ['fixed', 'Picture'],
                      ['transom', 'Transom'],
                      ['vent', 'Vent (louvered)'],
                    ] as const
                  ).map(([x, l]) => (
                    <option key={x} value={x}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <div className="two">
                <IntField label="Muntin cols" value={o.muntinCols} min={1} max={12} onCommit={(v) => up({ muntinCols: v })} />
                <IntField label="Muntin rows" value={o.muntinRows} min={1} max={12} onCommit={(v) => up({ muntinRows: v })} />
              </div>
            </>
          )}
          <MaterialSelect label="Frame" value={o.frameMaterialId} onChange={(id) => up({ frameMaterialId: id })} />
          {actions}
        </>
      );
    }

    if (sel.kind === 'slab') {
      const sl = p.slabs[sel.id];
      if (!sl) return null;
      return (
        <>
          <h4>{sl.name ?? 'Slab'}</h4>
          <p className="note">{sl.kind} · {p.levels[sl.levelId]?.name}</p>
          <LengthField label="Thickness" value={sl.thickness ?? p.levels[sl.levelId].slabThickness} min={0.03} onCommit={(v) => void s.edit('Slab thickness', (d) => void (d.slabs[sl.id].thickness = v), 'slab-th' + sl.id)} />
          <LengthField label="Top offset" value={sl.topOffset} onCommit={(v) => void s.edit('Slab offset', (d) => void (d.slabs[sl.id].topOffset = v), 'slab-off' + sl.id)} />
          <MaterialSelect label="Top" value={sl.topMaterialId} onChange={(id) => s.edit('Slab material', (d) => void (d.slabs[sl.id].topMaterialId = id))} />
          <MaterialSelect label="Edge" value={sl.sideMaterialId} onChange={(id) => s.edit('Slab material', (d) => void (d.slabs[sl.id].sideMaterialId = id))} />
          {actions}
        </>
      );
    }

    if (sel.kind === 'room') {
      const r = p.rooms[sel.id];
      if (!r) return null;
      return (
        <>
          <h4>{r.name}</h4>
          <p className="note">{r.kind} · {p.levels[r.levelId]?.name}</p>
          <TextField label="Name" value={r.name} onCommit={(v) => s.edit('Rename room', (d) => void (d.rooms[r.id].name = v))} />
          <MaterialSelect label="Floor" value={r.floorMaterialId} onChange={(id) => s.edit('Floor material', (d) => void (d.rooms[r.id].floorMaterialId = id))} />
          <MaterialSelect label="Ceiling" value={r.ceilingMaterialId} onChange={(id) => s.edit('Ceiling material', (d) => void (d.rooms[r.id].ceilingMaterialId = id))} />
          <Check label="Show ceiling" checked={r.showCeiling} onChange={(x) => s.edit('Ceiling', (d) => void (d.rooms[r.id].showCeiling = x))} />
          <CeilingFields roomId={r.id} />
          <RoomWalls roomId={r.id} />
        </>
      );
    }

    if (sel.kind === 'roof') {
      const r = p.roofs[sel.id];
      if (!r) return null;
      if (r.footprint && r.footprint.length >= 3) return <RoofV2Fields roofId={r.id} />;
      return (
        <>
          <h4>{r.name ?? 'Roof'}</h4>
          <p className="note">{r.kind} · ridge along {r.ridgeAxis.toUpperCase()}</p>
          <label className="field">
            <span>Pitch (rise / 12)</span>
            <input type="number" min={0.5} max={18} step={0.5} value={Math.round(r.pitch * 12 * 10) / 10} onChange={(e) => s.edit('Roof pitch', (d) => void (d.roofs[r.id].pitch = Math.max(0.04, Number(e.target.value) / 12)), 'roof-p' + r.id)} />
          </label>
          <LengthField label="Eave overhang" value={r.eaveOverhang} min={0} onCommit={(v) => void s.edit('Overhang', (d) => void (d.roofs[r.id].eaveOverhang = v), 'roof-e' + r.id)} />
          <LengthField label="Rake overhang" value={r.rakeOverhang} min={0} onCommit={(v) => void s.edit('Overhang', (d) => void (d.roofs[r.id].rakeOverhang = v), 'roof-r' + r.id)} />
          <MaterialSelect label="Roofing" value={r.materialId} onChange={(id) => s.edit('Roof material', (d) => void (d.roofs[r.id].materialId = id))} />
        </>
      );
    }

    if (sel.kind === 'stair') {
      const st = p.stairs[sel.id];
      if (!st) return null;
      return (
        <>
          <h4>{st.name ?? 'Stair'}</h4>
          <p className="note">Serving {st.levelIds.map((id) => p.levels[id]?.name).join(' → ')}.</p>
          <label className="field">
            <span>Layout</span>
            <select value={st.type ?? 'switchback'} onChange={(e) => s.edit('Stair layout', (d) => void (d.stairs[st.id].type = e.target.value as NonNullable<typeof st.type>))}>
              <option value="straight">Straight</option>
              <option value="L">L (one turn)</option>
              <option value="U">U (landing, turn back)</option>
              <option value="switchback">Switchback (stacked U)</option>
            </select>
          </label>
          <div className="actions">
            <button onClick={() => s.edit('Flip stair side', (d) => void (d.stairs[st.id].side = { x: -st.side.x, z: -st.side.z }))}>Turn the other way</button>
          </div>
          <IntField label="Risers per flight" value={st.risersPerFlight} min={4} max={14} onCommit={(v) => s.edit('Stair risers', (d) => void (d.stairs[st.id].risersPerFlight = v), 'stair-r')} />
          <LengthField label="Tread depth" value={st.treadDepth} min={0.2} onCommit={(v) => void s.edit('Stair tread', (d) => void (d.stairs[st.id].treadDepth = v), 'stair-t')} />
          <LengthField label="Lane width" value={st.laneWidth} min={0.6} onCommit={(v) => void s.edit('Stair width', (d) => void (d.stairs[st.id].laneWidth = v), 'stair-w')} />
          <MaterialSelect label="Material" value={st.materialId} onChange={(id) => s.edit('Stair material', (d) => void (d.stairs[st.id].materialId = id))} />
          <p className="note">{st.autoHole ? 'The floor above opens over the stair by itself.' : 'Floor openings above this stair are separate slab holes. Resizing the stair does not resize them.'}</p>
        </>
      );
    }
    if (sel.kind === 'dimension') {
      const dm = p.dimensions?.[sel.id];
      if (!dm) return null;
      return (
        <>
          <h4 className="insp-title">Dimension</h4>
          <p className="note">{formatLength(Math.hypot(dm.b.x - dm.a.x, dm.b.z - dm.a.z), u, 16)} · {p.levels[dm.levelId]?.name}</p>
          <LengthField label="Offset from the points" value={dm.offset} onCommit={(v) => void s.edit('Dimension offset', (d) => void (d.dimensions![dm.id].offset = v), 'dim-off' + dm.id)} />
          <div className="actions">
            <button className="danger" onClick={s.deleteSelected}>
              Delete
            </button>
          </div>
        </>
      );
    }
    return null;
  }
}

void FT;

/** Paint every wall face that looks into this room, or grab those walls for more edits. */
function RoomWalls({ roomId }: { roomId: string }) {
  const s = useApp();
  const p = s.hist.project;
  const r = p.rooms[roomId];
  if (!r) return null;
  const list = wallsOfRoom(p, r);
  const faces = list.flatMap((g) => {
    const w = p.walls[g.id];
    const sg = sideFacingRoom(w, r);
    return sg ? [{ id: w.id, side: sg === 1 ? 'A' : 'B' }] : [];
  });
  return (
    <>
      {faces.length > 0 && (
        <BatchMaterial
          label="Walls in this room"
          values={faces.map((f) => (f.side === 'A' ? p.walls[f.id].finishA : p.walls[f.id].finishB))}
          onPick={(id) =>
            s.edit(`${r.name} walls`, (d) => {
              for (const f of faces) {
                const w = d.walls[f.id];
                if (!w || w.locked) continue;
                if (f.side === 'A') w.finishA = id;
                else w.finishB = id;
              }
            })
          }
        />
      )}
      <div className="actions">
        <button onClick={() => s.selectMany(list)} disabled={!list.length}>
          Select its {list.length} walls
        </button>
      </div>
    </>
  );
}

/** Ceiling shape for a room: flat, vault, shed, tray or following the roof. Walls fill up to it on their own. */
function CeilingFields({ roomId }: { roomId: string }) {
  const s = useApp();
  const p = s.hist.project;
  const r = p.rooms[roomId];
  if (!r) return null;
  const lv = p.levels[r.levelId];
  const cur = r.ceiling ?? { kind: 'flat' as const, base: r.ceilingHeight ?? lv.ceilingHeight };
  const set = (patch: Partial<NonNullable<typeof r.ceiling>>, key?: string) =>
    s.edit('Ceiling shape', (d) => {
      const room = d.rooms[roomId];
      room.ceiling = { ...cur, ...patch };
      if (room.ceiling.kind === 'flat' && patch.kind === 'flat' && !r.ceiling) delete room.ceiling;
    }, key ? key + roomId : undefined);
  const sloped = cur.kind === 'gableVault' || cur.kind === 'shed';
  return (
    <div className="box">
      <label className="field">
        <span>Ceiling shape</span>
        <select
          value={cur.kind}
          onChange={(e) => {
            const kind = e.target.value as typeof cur.kind;
            set({ kind, pitch: cur.pitch ?? (kind === 'shed' ? 0.25 : 0.5), ridgeAxis: cur.ridgeAxis ?? 0, ...(kind === 'tray' ? { rise: cur.rise ?? 0.3, inset: cur.inset ?? 0.6 } : {}) });
          }}
        >
          <option value="flat">Flat</option>
          <option value="gableVault">Vaulted (gable)</option>
          <option value="shed">Shed (one slope)</option>
          <option value="tray">Tray</option>
          <option value="followRoof">Follow the roof</option>
        </select>
      </label>
      <LengthField label={sloped ? 'Height at the walls' : 'Height'} value={cur.base} min={1.2} onCommit={(v) => void set({ base: v }, 'ceil-b')} />
      {sloped && (
        <>
          <label className="field">
            <span>Pitch (rise / 12)</span>
            <input type="number" min={0.5} max={24} step={0.25} value={Math.round((cur.pitch ?? 0.5) * 12 * 100) / 100} onChange={(e) => set({ pitch: Math.max(0.02, Number(e.target.value) / 12) }, 'ceil-p')} />
          </label>
          <div className="seg wide" role="group" aria-label={cur.kind === 'shed' ? 'Rises toward' : 'Ridge runs'}>
            {[0, Math.PI / 2, Math.PI, -Math.PI / 2].slice(0, cur.kind === 'shed' ? 4 : 2).map((ang, i) => (
              <button key={i} className={Math.abs((cur.ridgeAxis ?? 0) - ang) < 1e-6 ? 'on' : ''} onClick={() => set({ ridgeAxis: ang })}>
                {cur.kind === 'shed' ? ['West', 'North', 'East', 'South'][i] : ['East-west', 'North-south'][i]}
              </button>
            ))}
          </div>
          <LengthField label="Flat top above the walls (0 = none)" value={cur.rise ?? 0} min={0} onCommit={(v) => void set({ rise: v > 0 ? v : undefined }, 'ceil-r')} />
        </>
      )}
      {cur.kind === 'tray' && (
        <>
          <LengthField label="Tray raise" value={cur.rise ?? 0.3} min={0.05} onCommit={(v) => void set({ rise: v }, 'ceil-r')} />
          <LengthField label="Tray border" value={cur.inset ?? 0.6} min={0.1} onCommit={(v) => void set({ inset: v }, 'ceil-i')} />
        </>
      )}
    </div>
  );
}

/** Polygon roof: pitch and overhang for every eave, each edge as eave or gable, dormer host, finishes. */
function RoofV2Fields({ roofId }: { roofId: string }) {
  const s = useApp();
  const p = s.hist.project;
  const r = p.roofs[roofId];
  if (!r || !r.footprint) return null;
  const fp = r.footprint;
  const specs = fp.map((_, i) => r.edgeSpecs?.[i] ?? { type: 'eave' as const, pitch: r.pitch, overhang: r.eaveOverhang });
  const setSpecs = (fn: (sp: typeof specs) => typeof specs, key?: string) => s.edit('Roof edges', (d) => void (d.roofs[roofId].edgeSpecs = fn(specs.map((x) => ({ ...x })))), key ? key + roofId : undefined);
  const hosts = Object.values(p.roofs).filter((o) => o.id !== roofId && o.levelId === r.levelId && o.footprint && !o.dormerOf);
  const u = p.view.units;
  return (
    <>
      <h4>{r.name ?? 'Roof'}</h4>
      <p className="note">{fp.length} sides · {specs.filter((x) => x.type === 'eave').length} slopes{r.dormerOf ? ' · dormer' : ''}</p>
      <TextField label="Name" value={r.name ?? ''} onCommit={(v) => s.edit('Rename roof', (d) => void (d.roofs[roofId].name = v))} />
      <label className="field">
        <span>Pitch for every slope (rise / 12)</span>
        <input type="number" min={0.5} max={24} step={0.5} value={Math.round((specs.find((x) => x.type === 'eave')?.pitch ?? r.pitch) * 12 * 10) / 10} onChange={(e) => { const k = Math.max(0.04, Number(e.target.value) / 12); setSpecs((sp) => sp.map((x) => ({ ...x, pitch: k })), 'roof-p'); }} />
      </label>
      <LengthField label="Eave overhang" value={specs.find((x) => x.type === 'eave')?.overhang ?? r.eaveOverhang} min={0} onCommit={(v) => void setSpecs((sp) => sp.map((x) => (x.type === 'eave' ? { ...x, overhang: v } : x)), 'roof-o')} />
      <LengthField label="Rake overhang" value={specs.find((x) => x.type === 'gable')?.overhang ?? r.rakeOverhang} min={0} onCommit={(v) => void setSpecs((sp) => sp.map((x) => (x.type === 'gable' ? { ...x, overhang: v } : x)), 'roof-g')} />
      <LengthField label="Height above the level top" value={r.baseOffset} onCommit={(v) => void s.edit('Roof height', (d) => void (d.roofs[roofId].baseOffset = v), 'roof-b' + roofId)} />
      <div className="box">
        <h5>Edges</h5>
        <ul className="roof-edges">
          {specs.map((x, i) => {
            const a = fp[i];
            const b = fp[(i + 1) % fp.length];
            return (
              <li key={i}>
                <span>
                  {i + 1} · {formatLength(Math.hypot(b.x - a.x, b.z - a.z), u)}
                </span>
                <div className="seg" role="group" aria-label={`Edge ${i + 1}`}>
                  {(['eave', 'gable'] as const).map((t) => (
                    <button key={t} className={x.type === t ? 'on' : ''} aria-pressed={x.type === t} onClick={() => setSpecs((sp) => sp.map((y, j) => (j === i ? { ...y, type: t, overhang: t === 'gable' ? r.rakeOverhang : r.eaveOverhang } : y)))}>
                      {t === 'eave' ? 'Slope' : 'Gable'}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      <Check label="Close gable ends" checked={r.gableEnds} onChange={(x) => s.edit('Gable ends', (d) => void (d.roofs[roofId].gableEnds = x))} />
      {hosts.length > 0 && (
        <label className="field">
          <span>Dormer on</span>
          <select value={r.dormerOf ?? ''} onChange={(e) => s.edit('Dormer', (d) => { if (e.target.value) d.roofs[roofId].dormerOf = e.target.value; else delete d.roofs[roofId].dormerOf; })}>
            <option value="">Not a dormer</option>
            {hosts.map((h) => (
              <option key={h.id} value={h.id}>{h.name ?? h.id}</option>
            ))}
          </select>
        </label>
      )}
      <MaterialSelect label="Roofing" value={r.materialId} onChange={(id) => s.edit('Roof material', (d) => void (d.roofs[roofId].materialId = id))} />
      <MaterialSelect label="Gable ends" value={r.gableMaterialId} onChange={(id) => s.edit('Gable material', (d) => void (d.roofs[roofId].gableMaterialId = id))} />
      {r.dormerOf && <MaterialSelect label="Dormer walls" value={r.wallMaterialId ?? r.gableMaterialId} onChange={(id) => s.edit('Dormer walls', (d) => void (d.roofs[roofId].wallMaterialId = id))} />}
      <div className="actions">
        <button className="danger" onClick={s.deleteSelected}>Delete roof</button>
      </div>
    </>
  );
}

/** Gable peak and cladding bands for a wall. Ceilings can also raise walls on their own (vaults). */
function WallTopFields({ wallId }: { wallId: string }) {
  const s = useApp();
  const p = s.hist.project;
  const w = p.walls[wallId];
  if (!w) return null;
  const lv = p.levels[w.levelId];
  const L = Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
  const base = w.height ?? lv.ceilingHeight;
  const peak = w.topProfile && w.topProfile.length === 3 ? w.topProfile[1][1] : null;
  const cl = w.cladding;
  const setCl = (c: typeof cl) => s.updateWall(w.id, { cladding: c });
  return (
    <div className="box">
      <LengthField
        label="Gable peak in the middle (0 = none)"
        value={peak ?? 0}
        min={0}
        onCommit={(v) => void s.updateWall(w.id, v > base + 1e-3 ? { topProfile: [[0, base], [L / 2, v], [L, base]], heightEnd: undefined } : { topProfile: undefined }, 'wall-peak')}
      />
      <label className="field">
        <span>Lower band (wainscot)</span>
        <select value={cl ? cl.side : ''} onChange={(e) => setCl(e.target.value ? { side: e.target.value as 'A' | 'B', zones: cl?.zones.length ? cl.zones : [{ z0: -lv.slabThickness, z1: 1.0, materialId: 'brick-red' }] } : undefined)}>
          <option value="">None</option>
          <option value="A">On side A</option>
          <option value="B">On side B</option>
        </select>
      </label>
      {cl && cl.zones[0] && (
        <>
          <LengthField label="Band top above the floor" value={cl.zones[0].z1} min={0.05} onCommit={(v) => void setCl({ ...cl, zones: [{ ...cl.zones[0], z1: v }, ...cl.zones.slice(1)] })} />
          <MaterialSelect label="Band material" value={cl.zones[0].materialId} onChange={(id) => setCl({ ...cl, zones: [{ ...cl.zones[0], materialId: id }, ...cl.zones.slice(1)] })} />
        </>
      )}
    </div>
  );
}
