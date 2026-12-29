import React, { useRef, useState } from 'react';
import {
  parseProviderUrl,
  PasteButton,
  EyeToggle,
  ProviderCard,
  FieldRow,
  PrimaryLoadButton
} from './providerUi';
import M3UFallback from './M3UFallback';

/**
 * XtreamPanel — the Xtream Login tab body. A single Provider Card
 * holds the credential trio (Server URL · Username · Password) with
 * icon-tile labels, inline URL validation, and a paste/eye toggle
 * pair on the relevant fields. Below the card, the M3U fallback
 * lives in a collapsible single-row drawer so the primary path
 * (credentials → Load) gets visual priority.
 */
const XtreamPanel = ({
  xtreamServer, xtreamUsername, xtreamPassword,
  setXtreamServer, setXtreamUsername, setXtreamPassword,
  m3uUrl, setM3uUrl, m3uFile, setM3uFile,
  isLoading, onLoad, Dropzone
}) => {
  // Detect "restored from localStorage" — we infer it from the
  // initial mount state: if any field is pre-filled when the panel
  // first renders, the user is returning. The chip is dismissible
  // and never reappears until next mount.
  const initialFilledRef = useRef(
    Boolean((xtreamServer || '').trim() || (xtreamUsername || '').trim() || (xtreamPassword || '').trim())
  );
  const [restored, setRestored] = useState(initialFilledRef.current);
  const [passwordVisible, setPasswordVisible] = useState(false);

  const clearRestored = () => {
    setXtreamServer(''); setXtreamUsername(''); setXtreamPassword('');
    setRestored(false);
  };

  // URL validation — show a parsed host:port preview when valid, a
  // rose hint when content is present but malformed.
  const urlParsed = parseProviderUrl(xtreamServer);
  const urlInvalid = xtreamServer.trim().length > 0 && !urlParsed;

  const canLoad = Boolean(
    !isLoading
    && xtreamServer.trim()
    && xtreamUsername.trim()
    && xtreamPassword
  );

  return (
    <div className="mt-6 space-y-4">
      <ProviderCard
        kind="xtream"
        restored={restored}
        onClearRestored={clearRestored}
      >
        {/* Server URL */}
        <FieldRow
          icon="globe"
          iconColor="sky"
          label="Server URL"
          type="text"
          placeholder="http://example.com:8080"
          value={xtreamServer}
          onChange={(e) => setXtreamServer(e.target.value)}
          disabled={isLoading}
          spellCheck={false}
          autoComplete="off"
          validationMessage={
            urlParsed ? `${urlParsed.host}:${urlParsed.port} · ${urlParsed.protocol}`
            : urlInvalid ? 'Looks malformed — expected http://host:port'
            : null
          }
          validationTone={urlParsed ? 'emerald' : urlInvalid ? 'rose' : 'slate'}
          hint="Paste the URL your provider gave you. Port defaults to 80/443."
        />
        {/* Paste affordance is rendered as a sibling row beneath since
            embedding inside the input would crowd the validation. */}
        <div className="pl-[2.375rem] -mt-0.5 flex justify-end">
          <PasteButton
            disabled={isLoading}
            onPaste={(text) => {
              // Try to auto-extract URL + credentials when the user
              // pastes an M3U-style URL like
              //   http://host/get.php?username=X&password=Y&type=...
              // — saves them from manually splitting it.
              const trimmed = text.trim();
              try {
                const u = new URL(trimmed);
                const user = u.searchParams.get('username');
                const pass = u.searchParams.get('password');
                if (user || pass) {
                  setXtreamServer(`${u.protocol}//${u.host}`);
                  if (user) setXtreamUsername(user);
                  if (pass) setXtreamPassword(pass);
                  return;
                }
              } catch { /* not a URL with auth — just fall through */ }
              setXtreamServer(trimmed);
            }}
          />
        </div>

        {/* Username */}
        <FieldRow
          icon="user"
          iconColor="slate"
          label="Username"
          type="text"
          placeholder="Your Xtream username"
          value={xtreamUsername}
          onChange={(e) => setXtreamUsername(e.target.value)}
          disabled={isLoading}
          autoComplete="username"
          hint=""
        />

        {/* Password */}
        <FieldRow
          icon="key"
          iconColor="slate"
          label="Password"
          type={passwordVisible ? 'text' : 'password'}
          placeholder="Your Xtream password"
          value={xtreamPassword}
          onChange={(e) => setXtreamPassword(e.target.value)}
          disabled={isLoading}
          autoComplete="current-password"
          rightAdornment={
            <EyeToggle
              visible={passwordVisible}
              onToggle={() => setPasswordVisible((v) => !v)}
              disabled={isLoading}
            />
          }
          hint=""
        />
      </ProviderCard>

      {/* M3U fallback — collapsed drawer at the bottom of the panel.
          The Xtream tab's primary affordance is the credentials
          above; M3U is the alternative path. */}
      <M3UFallback
        m3uUrl={m3uUrl}
        setM3uUrl={setM3uUrl}
        m3uFile={m3uFile}
        setM3uFile={setM3uFile}
        disabled={isLoading}
        Dropzone={Dropzone}
        hasContent={Boolean((m3uUrl || '').trim() || m3uFile)}
      />

      {/* Footer action band — Test connection (placeholder) on the
          left, primary Load button on the right. */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/60">
        <button
          type="button"
          disabled
          title="Coming soon — quick credentials check without a full load"
          className="inline-flex items-center gap-1.5 h-8 px-2.5 whitespace-nowrap rounded-md border border-slate-800 bg-slate-900/40 text-slate-600 cursor-not-allowed"
        >
          <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em]">
            Test connection · soon
          </span>
        </button>

        <PrimaryLoadButton
          label="Load Xtream Channels"
          loading={isLoading}
          disabled={!canLoad}
          onClick={onLoad}
        />
      </div>
    </div>
  );
};

export default XtreamPanel;
