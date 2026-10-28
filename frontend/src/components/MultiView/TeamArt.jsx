import React, { useState } from 'react';
import { teamMonogram, teamHue } from './slateData';

/**
 * Team marks for the Lineup shelf and tile score lines. ESPN events carry
 * real logos and colours (live_events.team_art); every other source falls
 * back to a monogram tinted by the team's colour, or a stable hue from the
 * name. A logo that fails to load also falls back to the monogram.
 */

// { logo, color, alt, abbr } for one side, or null.
export function teamArtOf(event, side) {
  const art = event?.team_art;
  if (!art || typeof art !== 'object') return null;
  return art[side] || null;
}

// Near-black team colours (#000000, #111111) read as nothing on the dark
// ground; use the alternate colour instead when there is one.
function usableColor(art) {
  const pick = (hex) => {
    if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
    const n = parseInt(hex.slice(1), 16);
    const lum = 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
    return lum < 28 ? null : hex;
  };
  return pick(art?.color) || pick(art?.alt);
}

export function TeamMark({ name, art, size = 34 }) {
  const [broken, setBroken] = useState(false);
  if (art?.logo && !broken) {
    return (
      <img
        src={art.logo}
        alt=""
        aria-hidden="true"
        loading="lazy"
        width={size}
        height={size}
        onError={() => setBroken(true)}
        className="flex-shrink-0 object-contain"
        style={{ width: size, height: size, filter: 'drop-shadow(0 2px 6px rgba(0,0,0,0.55))' }}
      />
    );
  }
  // No logo: a round crest in the team's colour (or a stable hue), so it
  // reads as a mark in its own right rather than an empty logo slot.
  const color = usableColor(art);
  const hue = teamHue(name);
  const tint = color || `hsl(${hue} 45% 45%)`;
  return (
    <span
      aria-hidden="true"
      className="inline-flex items-center justify-center flex-shrink-0 font-extrabold"
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background: `radial-gradient(circle at 30% 25%, color-mix(in srgb, ${tint} 55%, #ffffff 0%), color-mix(in srgb, ${tint} 35%, #0e0f12) 75%)`,
        boxShadow: `inset 0 0 0 1.5px color-mix(in srgb, ${tint} 70%, #ffffff 15%), 0 2px 6px rgba(0,0,0,0.5)`,
        color: '#f4f4f5',
        letterSpacing: '0.02em',
        fontSize: Math.max(8.5, Math.round(size * 0.28))
      }}
    >
      {art?.abbr || teamMonogram(name)}
    </span>
  );
}

// The card's backdrop: each team's colour washing in from its own side over
// the surface, so a card reads as these two teams before the text does.
export function teamWash(event, base) {
  const a = usableColor(teamArtOf(event, 'away'));
  const h = usableColor(teamArtOf(event, 'home'));
  if (!a && !h) return base;
  const layers = [];
  if (a) layers.push(`radial-gradient(90% 130% at 0% 0%, ${a}38, transparent 62%)`);
  if (h) layers.push(`radial-gradient(90% 130% at 100% 100%, ${h}38, transparent 62%)`);
  layers.push(base);
  return layers.join(', ');
}
