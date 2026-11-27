import { useApp } from '../store/useApp';
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store/store';
import { saveFile } from '../store/files';

/** Keeps the last dialog mounted for the 180 ms exit so close is never an instant cut. Input stays live; a reopen cancels the exit. */
function useExit<T>(value: T | null, ms = 180): { shown: T | null; closing: boolean } {
  const last = useRef<T | null>(value);
  const [closing, setClosing] = useState(false);
  if (value !== null) last.current = value;
  useEffect(() => {
    if (value !== null) return setClosing(false);
    if (last.current === null) return;
    setClosing(true);
    const t = setTimeout(() => {
      last.current = null;
      setClosing(false);
    }, ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return { shown: value ?? last.current, closing: value === null && last.current !== null };
}

export function Dialogs() {
  const s = useApp();
  const { shown, closing } = useExit(s.dialog);
  const toastEls = s.toasts;
  useEffect(() => {
    if (!s.dialog) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        s.setDialog(null);
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [s.dialog]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className="toasts" aria-live="polite">
        {toastEls.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} onClick={() => s.dismissToast(t.id)}>
            {t.text}
          </div>
        ))}
      </div>
      {shown && (
        <div className="scrim" data-state={closing ? 'closing' : 'open'} onMouseDown={(e) => e.target === e.currentTarget && s.setDialog(null)}>
          <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
            {shown === 'reset' && (
              <>
                <h3 id="dlg-title">Reset to the starter house?</h3>
                <p>This puts the starter house back in this slot and clears undo history. Export first if you want to keep your version.</p>
                <div className="actions">
                  <button onClick={() => s.setDialog(null)} autoFocus>
                    Cancel
                  </button>
                  <button
                    className="danger"
                    onClick={() => {
                      s.setDialog(null);
                      s.resetToStarter();
                    }}
                  >
                    Reset project
                  </button>
                </div>
              </>
            )}
            {shown === 'import-error' && (
              <>
                <h3 id="dlg-title">That file can't be imported</h3>
                <p>The current project was not changed.</p>
                <ul className="errs">
                  {s.importErrors.slice(0, 14).map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                  {s.importErrors.length > 14 && <li>...and {s.importErrors.length - 14} more.</li>}
                </ul>
                <div className="actions">
                  <button onClick={() => s.setDialog(null)} autoFocus>
                    Close
                  </button>
                </div>
              </>
            )}
            {shown === 'export' && (
              <>
                <h3 id="dlg-title">Export</h3>
                <ExportMore close={() => s.setDialog(null)} />
                <p>Current view as a PNG:</p>
                <div className="actions">
                  {[1, 2, 3].map((k) => (
                    <button
                      key={k}
                      onClick={() => {
                        s.setDialog(null);
                        s.requestExport(k);
                      }}
                    >
                      {k}x
                    </button>
                  ))}
                  <button onClick={() => s.setDialog(null)}>Cancel</button>
                </div>
              </>
            )}
            {shown === 'help' && <Help close={() => s.setDialog(null)} />}
          </div>
        </div>
      )}
    </>
  );
}

function Help({ close }: { close: () => void }) {
  return (
    <>
      <h3 id="dlg-title">Controls</h3>
      <div className="help">
        <section>
          <h5>Touch</h5>
          <p>One finger drags the view. Pinch zooms, two fingers slide the view. Tap to select; drag a selected piece to move it, twist two fingers to turn it. Double-tap empty ground to frame the house.</p>
          <p>Walk: left thumb walks (push to the edge to run), right side looks, tap selects.</p>
        </section>
        <section>
          <h5>Modes</h5>
          <p>X Explore · B Build · C Decorate · P Walk. The shelf at the bottom changes with the mode.</p>
        </section>
        <section>
          <h5>Views</h5>
          <p>1-6 Front / Back / Left / Right / Top / Under · 7 Iso · 8 Plan · 9 3D · F frame. Floor buttons on the left switch floors; tap the active one to isolate it.</p>
          <p>Flat views: wheel zooms at the cursor, drag pans. Iso and 3D: left-drag orbits, right-drag pans.</p>
        </section>
        <section>
          <h5>Editing</h5>
          <p>V select · W draw walls · click to start, click to end, Esc stops</p>
          <p>Shift or Ctrl click adds to the selection. Edit many walls at once, or pick a room and use Select its walls.</p>
          <p>Drag furniture to move. Orange handles resize and rotate. Q / E rotate by the snap angle.</p>
          <p>Ctrl+D duplicate · Delete removes · Esc cancels placement · Ctrl+Z / Ctrl+Shift+Z undo / redo</p>
          <p>Door / Window tools: hover a wall, click to place. Invalid spots show red.</p>
        </section>
        <section>
          <h5>Walkthrough</h5>
          <p>Click to capture the mouse · W A S D move · Shift run · Space jump · R reset · Esc release.</p>
        </section>
      </div>
      <div className="actions">
        <button onClick={close} autoFocus>
          Close
        </button>
      </div>
    </>
  );
}

/** Plan drawings, the wall schedule and 3D models. Everything derives from the project model. */
function ExportMore({ close }: { close: () => void }) {
  const p = useStore((st) => st.hist.project);
  const toast = useStore((st) => st.toast);
  const [scale, setScale] = useState(4);
  const [busy, setBusy] = useState('');
  const base = p.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'house';
  const lv = p.view.activeLevelId;
  const lvSlug = (p.levels[lv]?.name ?? lv).replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Export failed');
    } finally {
      setBusy('');
    }
  };
  const plan = async () => (await import('../io/planSvg')).planSvg(p, lv, scale);
  const scene = () => (window as unknown as { __three?: { get: () => { scene: import('three').Scene } } }).__three?.get().scene;
  return (
    <div className="export-more">
      <h5>Floor plan · {p.levels[lv]?.name}</h5>
      <div className="seg wide" role="group" aria-label="Plan scale">
        {[[4, '1/4" = 1 ft'], [8, '1/8" = 1 ft'], [2, '1/2" = 1 ft']].map(([k, l]) => (
          <button key={k} className={scale === k ? 'on' : ''} aria-pressed={scale === k} onClick={() => setScale(k as number)}>
            {l}
          </button>
        ))}
      </div>
      <div className="actions">
        <button disabled={!!busy} onClick={() => run('svg', async () => { const r = await plan(); await saveFile(`${base}-${lvSlug}.svg`, r.svg, 'image/svg+xml'); })}>SVG</button>
        <button disabled={!!busy} onClick={() => run('png', async () => { const r = await plan(); const { svgToPng } = await import('../io/planSvg'); await saveFile(`${base}-${lvSlug}.png`, await svgToPng(r.svg, r.widthIn, r.heightIn), 'image/png'); })}>PNG</button>
        <button disabled={!!busy} onClick={() => run('pdf', async () => { const r = await plan(); const { printPlan } = await import('../io/planSvg'); if (!printPlan(r.svg, r.widthIn, r.heightIn, p.name)) toast('error', 'Allow pop-ups to print the plan.'); })}>PDF (print)</button>
      </div>
      <h5>Wall schedule</h5>
      <div className="actions">
        <button disabled={!!busy} onClick={() => run('csv', async () => { const { wallScheduleCsv } = await import('../io/schedule'); await saveFile(`${base}-walls.csv`, wallScheduleCsv(p), 'text/csv'); })}>CSV</button>
      </div>
      <h5>3D model</h5>
      <div className="actions">
        <button disabled={!!busy} onClick={() => run('glb', async () => { const sc = scene(); if (!sc) throw new Error('Open the 3D view once first.'); const m = await import('../io/model3d'); await saveFile(`${base}.glb`, await m.exportGlb(m.collectExportItems(sc)), 'model/gltf-binary'); })}>GLB</button>
        <button disabled={!!busy} onClick={() => run('dae', async () => { const sc = scene(); if (!sc) throw new Error('Open the 3D view once first.'); const m = await import('../io/model3d'); await saveFile(`${base}-sketchup.zip`, await m.exportDaeZip(m.collectExportItems(sc), p.name), 'application/zip'); })}>SketchUp (.dae)</button>
      </div>
      {busy && <p className="note">Exporting…</p>}
      <p className="note">3D exports include what is showing now. Turn on the roof and every floor first for the whole house.</p>
      {void close}
    </div>
  );
}
