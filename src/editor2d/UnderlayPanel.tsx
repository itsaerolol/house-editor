import { useRef, useState } from 'react';
import { useStore } from '../store/store';
import { formatLength, parseLength } from '../model/units';
import { DEFAULT_UNDERLAY_SCALE, calibrate, loadImageFile, planView, usePlanUi } from './planUi';

/** Underlay controls for the active level: add an image, calibrate its scale, fade, turn, move, lock. */
export function UnderlayPanel() {
  const p = useStore((s) => s.hist.project);
  const tool = useStore((s) => s.tool);
  const setUnderlay = useStore((s) => s.setUnderlay);
  const toast = useStore((s) => s.toast);
  const ui = usePlanUi();
  const levelId = p.view.activeLevelId;
  const u = p.underlays?.[levelId];
  const file = useRef<HTMLInputElement>(null);
  const [real, setReal] = useState('');
  const [busy, setBusy] = useState(false);
  const units = p.view.units;

  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(png|jpeg)$/.test(f.type)) return toast('error', 'Pick a PNG or JPG image.');
    setBusy(true);
    try {
      const img = await loadImageFile(f);
      setUnderlay(levelId, { src: img.src, pxW: img.pxW, pxH: img.pxH, scale: DEFAULT_UNDERLAY_SCALE / img.shrink, center: { ...planView.center }, rotation: 0, opacity: 0.5, locked: false }, undefined, 'Add underlay');
      toast('success', 'Underlay added. Calibrate it with a line of known length.');
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Could not open that image.');
    } finally {
      setBusy(false);
      if (file.current) file.current.value = '';
    }
  };

  const startCalibrate = () => {
    usePlanUi.setState({ calib: {}, underlayMove: false });
    useStore.getState().setTool('calibrate');
  };
  const applyCalibration = () => {
    const { a, b } = ui.calib;
    const L = parseLength(real, units);
    if (!u || !a || !b) return;
    if (L === null || L <= 0) return toast('error', `Can't read "${real}". Try 20' or 6.1 m.`);
    const next = calibrate(u, a, b, L);
    if (!next) return toast('error', 'Draw a longer line to calibrate.');
    setUnderlay(levelId, next, undefined, 'Calibrate underlay');
    usePlanUi.setState({ calib: {} });
    setReal('');
    useStore.getState().setTool('select');
    toast('success', `Scale set: that line is now ${formatLength(L, units, 16)}.`);
  };

  return (
    <div className="underlay-panel" role="dialog" aria-label="Underlay">
      <header>
        <b>Underlay</b>
        <small>{p.levels[levelId]?.name}</small>
      </header>
      <input ref={file} type="file" accept="image/png,image/jpeg" hidden onChange={(e) => void pick(e.target.files?.[0])} />
      {!u && (
        <>
          <p className="note">Put a plan image under this level and trace over it.</p>
          <button className="pill-btn primary" disabled={busy} onClick={() => file.current?.click()}>
            {busy ? 'Opening…' : 'Add PNG or JPG'}
          </button>
        </>
      )}
      {u && (
        <>
          {tool === 'calibrate' ? (
            <div className="calib">
              {!ui.calib.b ? (
                <p className="note">{ui.calib.a ? 'Now tap the other end of the known length.' : 'Tap one end of a length you know, like the scale bar.'}</p>
              ) : (
                <>
                  <label className="field">
                    <span>Real length</span>
                    <input autoFocus value={real} placeholder="20'" onChange={(e) => setReal(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && applyCalibration()} />
                  </label>
                  <button className="pill-btn primary" onClick={applyCalibration}>
                    Set scale
                  </button>
                </>
              )}
              <button className="pill-btn" onClick={() => (usePlanUi.setState({ calib: {} }), useStore.getState().setTool('select'))}>
                Cancel
              </button>
            </div>
          ) : (
            <button className="pill-btn" disabled={u.locked} onClick={startCalibrate}>
              Calibrate scale
            </button>
          )}
          <label className="field">
            <span>Opacity {Math.round(u.opacity * 100)}%</span>
            <input type="range" min={0.1} max={1} step={0.05} value={u.opacity} onChange={(e) => setUnderlay(levelId, { opacity: +e.target.value }, 'ul-op', 'Underlay opacity')} />
          </label>
          <label className="field">
            <span>Turn {u.rotation.toFixed(1)}°</span>
            <input type="range" min={-180} max={180} step={0.5} value={u.rotation} disabled={u.locked} onChange={(e) => setUnderlay(levelId, { rotation: +e.target.value }, 'ul-rot', 'Turn underlay')} />
          </label>
          <div className="row">
            <button className={'pill-btn' + (ui.underlayMove ? ' on' : '')} disabled={u.locked} aria-pressed={ui.underlayMove} onClick={() => usePlanUi.setState({ underlayMove: !ui.underlayMove })}>
              {ui.underlayMove ? 'Done moving' : 'Move'}
            </button>
            <button className={'pill-btn' + (u.locked ? ' on' : '')} aria-pressed={u.locked} onClick={() => (setUnderlay(levelId, { locked: !u.locked }, undefined, u.locked ? 'Unlock underlay' : 'Lock underlay'), usePlanUi.setState({ underlayMove: false }))}>
              {u.locked ? 'Locked' : 'Lock'}
            </button>
            <button className="pill-btn" onClick={() => setUnderlay(levelId, { hidden: !u.hidden }, undefined, u.hidden ? 'Show underlay' : 'Hide underlay')}>
              {u.hidden ? 'Show' : 'Hide'}
            </button>
          </div>
          <div className="row">
            <button className="pill-btn" disabled={u.locked} onClick={() => file.current?.click()}>
              Replace
            </button>
            <button className="pill-btn danger" onClick={() => (setUnderlay(levelId, null), usePlanUi.setState({ underlayMove: false }))}>
              Remove
            </button>
          </div>
        </>
      )}
    </div>
  );
}
