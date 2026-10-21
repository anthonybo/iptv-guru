// Type for the multi-view drawers that share the slate's scoreboard look
// (Today's Slate, Other feeds). Fonts are injected once per page load, so the
// drawers stay self-contained — no index.html or global stylesheet edit.
export function ensureFontsLoaded() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('all-games-modal-fonts')) return;
  const link = document.createElement('link');
  link.id = 'all-games-modal-fonts';
  link.rel = 'stylesheet';
  link.href = 'https://fonts.googleapis.com/css2?family=Anton&family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600;9..40,700&family=JetBrains+Mono:wght@400;500;700&display=swap';
  document.head.appendChild(link);
}

export const FONT_DISPLAY = "'Anton', 'Bebas Neue', sans-serif";
export const FONT_BODY    = "'DM Sans', system-ui, sans-serif";
export const FONT_MONO    = "'JetBrains Mono', ui-monospace, 'SF Mono', monospace";
