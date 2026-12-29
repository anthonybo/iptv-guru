import React, { useRef, useState } from 'react';
import {
  parseProviderUrl,
  formatMacDisplay,
  isValidMac,
  ProviderCard,
  FieldRow,
  PrimaryLoadButton
} from './providerUi';

/**
 * StalkerPanel — twin of XtreamPanel for the MAG/Stalker tab. Same
 * Provider Card chrome with a violet spine + LED. The MAC field
 * normalises display (uppercase + colons every 2 chars) and shows
 * a green LED once the value resolves to 6 hex octets.
 */
const StalkerPanel = ({
  stalkerPortalUrl, stalkerMacAddress,
  setStalkerPortalUrl, setStalkerMacAddress,
  isLoading, onLoad
}) => {
  const initialFilledRef = useRef(
    Boolean((stalkerPortalUrl || '').trim() || (stalkerMacAddress || '').trim())
  );
  const [restored, setRestored] = useState(initialFilledRef.current);

  const clearRestored = () => {
    setStalkerPortalUrl(''); setStalkerMacAddress('');
    setRestored(false);
  };

  const urlParsed = parseProviderUrl(stalkerPortalUrl);
  const urlInvalid = stalkerPortalUrl.trim().length > 0 && !urlParsed;
  const macDisplay = formatMacDisplay(stalkerMacAddress);
  const macValid = isValidMac(stalkerMacAddress);
  const macHasContent = stalkerMacAddress.trim().length > 0;

  const canLoad = Boolean(!isLoading && stalkerPortalUrl.trim() && macValid);

  return (
    <div className="mt-6 space-y-4">
      <ProviderCard
        kind="stalker"
        restored={restored}
        onClearRestored={clearRestored}
      >
        {/* Portal URL */}
        <FieldRow
          icon="portal"
          iconColor="violet"
          label="Portal URL"
          type="text"
          placeholder="http://portal.url/stalker_portal/"
          value={stalkerPortalUrl}
          onChange={(e) => setStalkerPortalUrl(e.target.value)}
          disabled={isLoading}
          spellCheck={false}
          autoComplete="off"
          validationMessage={
            urlParsed ? `${urlParsed.host}:${urlParsed.port} · ${urlParsed.protocol}`
            : urlInvalid ? 'Looks malformed — expected http://host:port/'
            : null
          }
          validationTone={urlParsed ? 'emerald' : urlInvalid ? 'rose' : 'slate'}
          hint="The portal endpoint your MAG box would normally connect to."
        />

        {/* MAC Address */}
        <FieldRow
          icon="mac"
          iconColor="violet"
          label="MAC Address"
          type="text"
          placeholder="00:1A:79:XX:XX:XX"
          value={macDisplay}
          onChange={(e) => setStalkerMacAddress(e.target.value)}
          disabled={isLoading}
          spellCheck={false}
          autoComplete="off"
          maxLength={17}
          validationMessage={
            macValid ? 'Valid MAC · 6 octets'
            : macHasContent ? `Incomplete · ${macDisplay.replace(/:/g, '').length}/12 hex chars`
            : null
          }
          validationTone={macValid ? 'emerald' : macHasContent ? 'rose' : 'slate'}
          hint="Paste any format — we'll normalise to UPPER:CASE:WITH:COLONS."
        />
      </ProviderCard>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/60">
        <button
          type="button"
          disabled
          title="Coming soon — quick portal handshake test"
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
          label="Load MAG/Stalker Channels"
          loading={isLoading}
          disabled={!canLoad}
          onClick={onLoad}
        />
      </div>
    </div>
  );
};

export default StalkerPanel;
