import { useStore } from '../store/store';
import { LengthField } from '../ui/fields';
import type { Door } from '../model/types';
import { usePlanUi } from './planUi';
import { UnderlayPanel } from './UnderlayPanel';

/** Floating bar on the 2D plan: units, and options for the current tool or selection. The floor rail picks the level. */
export function PlanBar() {
  const p = useStore((s) => s.hist.project);
  const tool = useStore((s) => s.tool);
  const sel = useStore((s) => s.selection);
  const drawRef = useStore((s) => s.drawRef);
  const thick = useStore((s) => s.drawThickness);
  const divider = useStore((s) => s.drawDivider);
  const stairType = useStore((s) => s.stairType);
  const setView = useStore((s) => s.setView);
  const updateOpening = useStore((s) => s.updateOpening);
  const toast = useStore((s) => s.toast);
  const panel = usePlanUi((u) => u.underlayPanel);
  const hasUnderlay = !!p.underlays?.[p.view.activeLevelId];
  const door = sel?.kind === 'opening' && p.openings[sel.id]?.kind === 'door' ? (p.openings[sel.id] as Door) : null;
  const flip = (patch: Partial<Door>) => {
    if (!door) return;
    const errs = updateOpening(door.id, patch);
    if (errs.length) toast('error', errs[0]);
  };
  return (
    <>
    <div className="planbar" role="toolbar" aria-label="Plan options">
      <div className="seg" role="group" aria-label="Plan tools">
        <button className={tool === 'dimension' ? 'on' : ''} aria-pressed={tool === 'dimension'} onClick={() => useStore.getState().setTool(tool === 'dimension' ? 'select' : 'dimension')}>
          Measure
        </button>
        <button className={tool === 'slab' ? 'on' : ''} aria-pressed={tool === 'slab'} onClick={() => useStore.getState().setTool(tool === 'slab' ? 'select' : 'slab')}>
          Floor
        </button>
        <button className={tool === 'roof' ? 'on' : ''} aria-pressed={tool === 'roof'} onClick={() => useStore.getState().setTool(tool === 'roof' ? 'select' : 'roof')}>
          Roof
        </button>
        <button className={tool === 'stair' ? 'on' : ''} aria-pressed={tool === 'stair'} onClick={() => useStore.getState().setTool(tool === 'stair' ? 'select' : 'stair')}>
          Stair
        </button>
        <button className={panel || tool === 'calibrate' ? 'on' : ''} aria-pressed={panel} onClick={() => usePlanUi.setState({ underlayPanel: !panel })}>
          {hasUnderlay ? 'Underlay' : 'Add underlay'}
        </button>
      </div>
      <div className="seg" role="group" aria-label="Units">
        <button className={p.view.units === 'imperial' ? 'on' : ''} onClick={() => setView({ units: 'imperial' })} aria-pressed={p.view.units === 'imperial'}>
          ft
        </button>
        <button className={p.view.units === 'metric' ? 'on' : ''} onClick={() => setView({ units: 'metric' })} aria-pressed={p.view.units === 'metric'}>
          m
        </button>
      </div>
      {tool === 'stair' && (
        <div className="seg" role="group" aria-label="Stair layout">
          {(['straight', 'L', 'U'] as const).map((t) => (
            <button key={t} className={stairType === t ? 'on' : ''} aria-pressed={stairType === t} onClick={() => useStore.setState({ stairType: t })}>
              {t === 'straight' ? 'Straight' : t === 'L' ? 'L' : 'U'}
            </button>
          ))}
        </div>
      )}
      {tool === 'wall' && (
        <>
          <div className="seg" role="group" aria-label="What you draw">
            <button className={!divider ? 'on' : ''} aria-pressed={!divider} onClick={() => useStore.setState({ drawDivider: false })}>Wall</button>
            <button className={divider ? 'on' : ''} aria-pressed={divider} onClick={() => useStore.setState({ drawDivider: true })}>Divider</button>
          </div>
          {!divider && (
          <>
          <div className="seg" role="group" aria-label="Line you draw">
            {(['centre', 'inside', 'outside'] as const).map((r) => (
              <button key={r} className={drawRef === r ? 'on' : ''} onClick={() => useStore.setState({ drawRef: r })} aria-pressed={drawRef === r}>
                {r === 'centre' ? 'Centre' : r === 'inside' ? 'Inside' : 'Outside'}
              </button>
            ))}
          </div>
          <div className="plan-thick">
            <LengthField label="Thickness" value={thick} min={0.05} onCommit={(t) => void useStore.setState({ drawThickness: t })} />
          </div>
          </>
          )}
        </>
      )}
      {door && door.style !== 'garage' && door.style !== 'cased' && door.style !== 'sliding' && (
        <div className="seg" role="group" aria-label="Door">
          {door.style === 'single' && <button onClick={() => flip({ hinge: door.hinge === 'start' ? 'end' : 'start' })}>Flip hinge</button>}
          <button onClick={() => flip({ swingFlip: !door.swingFlip })}>Flip swing</button>
        </div>
      )}
    </div>
    {/* the inspector owns the right edge while something is selected */}
    {((panel && !sel) || tool === 'calibrate') && <UnderlayPanel />}
    </>
  );
}
