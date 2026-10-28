import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getToken } from './slateData';
import { LW } from './LineupShelf';

/**
 * Pair a TV: type the 6-digit code Guru Home shows on the TV (backend/routes/tv.js).
 * The TV then gets its own long-lived session to show live games and play them. Paired
 * TVs are listed here and can be removed, which signs that TV out at once.
 */
const api = async (path, opts = {}) => {
  const resp = await fetch(`/api${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}`, ...(opts.headers || {}) }
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.success === false) throw new Error(data.error || `HTTP ${resp.status}`);
  return data;
};

export default function TvPairingDialog({ onClose }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { tone, text }
  const [devices, setDevices] = useState([]);
  const input = useRef(null);

  const load = useCallback(async () => {
    try { setDevices((await api('/tv/devices')).devices || []); } catch { /* listing is optional */ }
  }, []);

  useEffect(() => {
    load();
    input.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [load, onClose]);

  const pair = async (e) => {
    e.preventDefault();
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 6) { setMessage({ tone: 'bad', text: 'Enter the 6-digit code shown on the TV.' }); return; }
    setBusy(true);
    try {
      const r = await api('/tv/pair/approve', { method: 'POST', body: JSON.stringify({ code: digits }) });
      setMessage({ tone: 'ok', text: `Paired ${r.deviceName || 'the TV'}. Its home screen will show live games in a few seconds.` });
      setCode('');
      load();
    } catch (err) {
      setMessage({ tone: 'bad', text: err.message });
    }
    setBusy(false);
  };

  const remove = async (id) => {
    try { await api(`/tv/devices/${id}`, { method: 'DELETE' }); load(); } catch (err) { setMessage({ tone: 'bad', text: err.message }); }
  };

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="tv-pair-title">
      <button type="button" aria-label="Close" tabIndex={-1} className="absolute inset-0 w-full h-full cursor-default" style={{ background: 'rgba(0,0,0,0.55)' }} onClick={onClose} />
      <div className="relative w-[min(480px,100%)] rounded-2xl p-7" style={{ background: LW.surface, boxShadow: `inset 0 0 0 1px ${LW.line}, 0 30px 60px -20px rgba(0,0,0,0.8)` }}>
        <h2 id="tv-pair-title" className="text-[20px] font-semibold" style={{ color: LW.text }}>Pair a TV</h2>
        <p className="mt-1.5 text-[14px] leading-snug" style={{ color: '#c4c4cc' }}>
          Guru Home shows a 6-digit code at the top of the TV's home screen. Enter it here.
        </p>
        <form onSubmit={pair} className="mt-5 flex gap-2">
          <input
            ref={input}
            id="tv-pair-code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, '').slice(0, 7))}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="123 456"
            aria-label="Code shown on the TV"
            className="flex-1 h-12 px-4 rounded-xl text-[24px] font-semibold tracking-[0.12em] tabular-nums bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            style={{ color: LW.text, boxShadow: `inset 0 0 0 1px ${LW.line}` }}
          />
          <button type="submit" disabled={busy} className="h-12 px-5 rounded-xl text-[15px] font-semibold disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60" style={{ background: LW.text, color: LW.ground }}>
            {busy ? 'Pairing…' : 'Pair'}
          </button>
        </form>
        {message && (
          <p className="mt-3 text-[14px]" role="status" style={{ color: message.tone === 'ok' ? '#4ade80' : '#f87171' }}>{message.text}</p>
        )}
        {devices.length > 0 && (
          <div className="mt-6">
            <h3 className="text-[14px] font-semibold" style={{ color: LW.text }}>Paired TVs</h3>
            <ul className="mt-2 space-y-1.5">
              {devices.map((d) => (
                <li key={d.id} className="flex items-center gap-3 px-3 py-2.5 rounded-lg" style={{ background: LW.ground }}>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[14px] font-medium truncate" style={{ color: LW.text }}>{d.device_name || 'TV'}</span>
                    <span className="block text-[12.5px]" style={{ color: '#9a9aa4' }}>Paired {d.approved_at ? new Date(d.approved_at).toLocaleDateString() : ''}</span>
                  </span>
                  <button type="button" onClick={() => remove(d.id)} className="h-8 px-3 rounded-lg text-[13px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60" style={{ background: 'rgba(255,255,255,0.09)', color: LW.text }}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
