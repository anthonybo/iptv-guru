/**
 * Stream-test run store.
 *
 * A bulk stream test is long-running and the user should not be pinned to the
 * page that started it — so the run lives here, above the router, and the
 * drawer that renders it is mounted next to ToastContainer in App.js.
 *
 * Follows the same singleton-plus-subscribe shape as Toast rather than a
 * context, so any route can read or drive a run without being wrapped.
 */

const PERSIST_KEY = 'myiptv:test-run:v1';

/**
 * A run outlives the page it was started from — but not, until now, a refresh.
 *
 * Honest limitation: reloading aborts the in-flight HTTP requests. The server
 * keeps probing (it never learns the client left) but those responses are lost,
 * so the client cannot reattach to them. What we CAN do is keep every verdict
 * already collected, say plainly that the run was interrupted, and offer to
 * re-run only the sources that never returned one.
 */
const hydrate = () => {
  try {
    const raw = localStorage.getItem(PERSIST_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (!saved || !Array.isArray(saved.sources) || saved.sources.length === 0) return null;
    // Anything mid-flight when the page went away has no verdict coming.
    const results = { ...(saved.results || {}) };
    Object.keys(results).forEach((id) => {
      if (results[id]?.status === 'testing') delete results[id];
    });
    return {
      ...saved,
      results,
      active: false,
      stopping: false,
      interrupted: !!saved.active,
    };
  } catch (e) {
    return null;
  }
};

let state = {
  active: false,       // a run is in flight
  open: false,         // drawer visible
  scope: null,         // which tab the run covers ('failing', 'all', …)
  sources: [],         // [{ id, label, host }]
  results: {},         // id -> { status, passed, tested, resolution, error }
  startedAt: null,
  finishedAt: null,
  cancelled: false,
  movedToWorking: 0,   // { passed, partial }
  stopping: false,
  interrupted: false,  // a reload killed the run mid-flight
  ...(hydrate() || {}),
};

const listeners = new Set();
const emit = () => { listeners.forEach((fn) => fn(state)); };

const persist = () => {
  try {
    if (!state.sources.length) localStorage.removeItem(PERSIST_KEY);
    else localStorage.setItem(PERSIST_KEY, JSON.stringify(state));
  } catch (e) { /* quota or private mode — the run just won't survive a reload */ }
};

const set = (patch) => { state = { ...state, ...patch }; persist(); emit(); };

export const subscribeTestRun = (fn) => {
  listeners.add(fn);
  fn(state);
  return () => listeners.delete(fn);
};

export const getTestRun = () => state;

/** Begin a run. Opens the drawer so the user sees it start. */
export const startTestRun = ({ scope, sources }) => {
  set({
    active: true,
    open: true,
    scope,
    sources,
    results: {},
    startedAt: Date.now(),
    finishedAt: null,
    cancelled: false,
    movedToWorking: 0,
    stopping: false,
    interrupted: false,
  });
};

/**
 * Mark a source as in flight. Without this every row sat at "—" until it
 * suddenly resolved, and with 5 streams x 5s timeouts a single source can take
 * ~35s — so the drawer looked idle for most of a run.
 */
export const markTestStarted = (sourceId) => {
  set({ results: { ...state.results, [sourceId]: { status: 'testing', startedAt: Date.now() } } });
};

/** Record one source's outcome as it lands. */
export const recordTestResult = (sourceId, result) => {
  set({ results: { ...state.results, [sourceId]: result } });
};

/**
 * Drop a source back to "not tested". Used when Stop aborts a request that was
 * already in flight: without this the row keeps its spinner forever, because
 * the verdict it was waiting for never arrives.
 */
export const clearTestResult = (sourceId) => {
  const next = { ...state.results };
  delete next[sourceId];
  set({ results: next });
};

export const finishTestRun = ({ cancelled = false, movedToWorking = 0 } = {}) => {
  set({ active: false, stopping: false, finishedAt: Date.now(), cancelled, movedToWorking });
};

/** Abandon a run entirely — used when the prober itself is unavailable. */
export const abortTestRun = (reason) => {
  set({ active: false, finishedAt: Date.now(), cancelled: true, abortReason: reason });
};

export const openTestDrawer = () => set({ open: true });
export const closeTestDrawer = () => set({ open: false });
export const toggleTestDrawer = () => set({ open: !state.open });
export const clearTestRun = () => set({
  active: false, open: false, scope: null, sources: [], results: {},
  startedAt: null, finishedAt: null, cancelled: false, movedToWorking: 0, stopping: false,
});

/** Re-run only the sources a reload left without a verdict. */
export const pendingTestIds = () =>
  state.sources.filter((s) => !state.results[s.id]).map((s) => s.id);

let resumeHandler = null;
export const setTestResumeHandler = (fn) => {
  resumeHandler = fn;
  // Subscribers evaluate canResumeTestRun() during render, so they need to be
  // told when the handler appears — otherwise the Resume affordance depends on
  // whichever component happened to render last.
  emit();
};
// Offered after a reload OR after Stop: in both cases sources were left
// without a verdict, and re-running only those is what the user wants.
export const canResumeTestRun = () =>
  !!resumeHandler
  && !state.active
  && (state.interrupted || state.cancelled)
  && pendingTestIds().length > 0;
export const resumeTestRun = () => { if (resumeHandler) resumeHandler(pendingTestIds()); };

/** Cancellation is owned by the page running the loop; this is the signal. */
let cancelHandler = null;
export const setTestCancelHandler = (fn) => { cancelHandler = fn; };
export const requestTestCancel = () => {
  // Flip immediately so the button can acknowledge the click; the run itself
  // takes a moment to unwind even with in-flight requests aborted.
  set({ stopping: true });
  if (cancelHandler) cancelHandler();
};

/**
 * Footer wording for what a finished run actually changed.
 *
 * "1 moved to Working" sitting next to "Passed 0" reads like a bug — the mover
 * was a PARTIAL, which now buckets as working. Name which kind moved so the
 * sentence agrees with the tab counts above it.
 *
 * @param {{passed:number, partial:number}|number} moved
 * @returns {string|null} null when nothing changed bucket
 */
export const describeMovedToWorking = (moved) => {
  const passed = typeof moved === 'object' && moved !== null ? (moved.passed || 0) : (moved || 0);
  const partial = typeof moved === 'object' && moved !== null ? (moved.partial || 0) : 0;
  if (!passed && !partial) return null;
  const parts = [];
  if (passed) parts.push(`${passed} passed`);
  if (partial) parts.push(`${partial} partial`);
  return `${parts.join(' + ')} moved to Working`;
};
