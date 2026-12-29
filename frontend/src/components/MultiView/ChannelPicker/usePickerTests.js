import { useEffect, useRef, useState } from 'react';

/** Testing rows before adding one: single tests, the picture preview, and Find working. */
export default function usePickerTests({ onTestChannel }) {
  // Probe verdicts, keyed like every other per-row map here. Kept across
  // re-renders so you can test several accounts for the same channel and
  // compare them side by side before committing one to a tile.
  const [testResults, setTestResults] = useState({});
  const [testingKey, setTestingKey] = useState(null);
  // The probe answers "does it stream"; only the picture answers "is this the
  // station I wanted". Several of these 200 entries are a healthy stream of
  // the wrong feed, so testing shows it rather than just scoring it.
  const [previewChannel, setPreviewChannel] = useState(null);

  const handleTest = async (e, channel) => {
    e.stopPropagation();
    e.preventDefault();
    if (!onTestChannel || testingKey) return;
    const key = `${channel.sourceId}::${channel.id}`;
    setPreviewChannel(channel);
    setTestingKey(key);
    try {
      const result = await onTestChannel(channel.sourceId, channel.id);
      setTestResults((prev) => ({ ...prev, [key]: result }));
    } finally {
      setTestingKey(null);
    }
  };

  // ── Auto-find ──────────────────────────────────────────────────────
  // Testing 200 near-identical entries by hand to find one that plays is
  // the work the machine should be doing. This walks the list in order,
  // probing each until one passes, and leaves every verdict behind so the
  // dead ones stay marked. Mirrors Auto-Find on the Channels page.
  const [autoFinding, setAutoFinding] = useState(false);
  const [autoFindProgress, setAutoFindProgress] = useState(null);
  const autoFindStopRef = useRef(false);
  // Closing the drawer ends the run; each test uses a connection on someone's account.
  useEffect(() => () => { autoFindStopRef.current = true; }, []);
  // Safety limit — a query matching hundreds of dead accounts should give up
  // rather than probe forever at ~2-6s each.
  const AUTO_FIND_MAX = 40;

  const stopAutoFind = () => { autoFindStopRef.current = true; };

  const runAutoFind = async (list) => {
    if (!onTestChannel || autoFinding || !list.length) return;
    autoFindStopRef.current = false;
    setAutoFinding(true);
    let found = null;
    try {
      const queue = list.slice(0, AUTO_FIND_MAX);
      for (let i = 0; i < queue.length; i += 1) {
        if (autoFindStopRef.current) break;
        const c = queue[i];
        const key = `${c.sourceId}::${c.id}`;
        // Trust a verdict already on screen rather than re-probing it.
        const existing = testResults[key];
        if (existing?.status === 'passed') { found = c; break; }
        if (existing?.status === 'failed') continue;

        setAutoFindProgress({ index: i + 1, total: queue.length, name: c.name });
        setPreviewChannel(c);
        setTestingKey(key);
        try {
          const result = await onTestChannel(c.sourceId, c.id);
          setTestResults((prev) => ({ ...prev, [key]: result }));
          if (result?.status === 'passed') { found = c; break; }
        } finally {
          setTestingKey(null);
        }
      }
    } finally {
      setAutoFinding(false);
      setAutoFindProgress(found ? { done: true, name: found.name } : { done: true, name: null });
      setTimeout(() => setAutoFindProgress(null), 4000);
    }
  };

  return {
    testResults, testingKey, previewChannel, setPreviewChannel, handleTest,
    autoFinding, autoFindProgress, stopAutoFind, runAutoFind
  };
}
