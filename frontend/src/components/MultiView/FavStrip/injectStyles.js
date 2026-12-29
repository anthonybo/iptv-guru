// ─── Style block (injected once — Tailwind config can't host these) ──
//
// All keyframes here are tightly scoped to this rail. Naming uses a
// `favstrip-` prefix so a sibling component can't accidentally
// clobber them. We use cubic-bezier(0.4,0,0.2,1) — the same
// material-fast curve the rest of the app uses for hover transitions.

const FAVSTRIP_STYLES = `
@keyframes favstrip-folder-glow {
  0%, 100% {
    box-shadow:
      0 0 0 1px rgba(255, 255, 255, 0.55),
      0 0 0 3px rgba(255, 255, 255, 0.12),
      0 6px 18px -6px rgba(255, 255, 255, 0.35);
  }
  50% {
    box-shadow:
      0 0 0 1px rgba(255, 255, 255, 0.85),
      0 0 0 4px rgba(255, 255, 255, 0.18),
      0 8px 22px -6px rgba(255, 255, 255, 0.50);
  }
}
@keyframes favstrip-popover-in {
  from { opacity: 0; transform: translateY(-2px) scaleY(0.97); transform-origin: top; }
  to   { opacity: 1; transform: translateY(0)    scaleY(1);    transform-origin: top; }
}
@keyframes favstrip-merge-flash {
  0%   { transform: scale(1);    background-color: rgba(255, 255, 255, 0); }
  40%  { transform: scale(1.025); background-color: rgba(255, 255, 255, 0.14); }
  100% { transform: scale(1);    background-color: rgba(255, 255, 255, 0); }
}
@keyframes favstrip-stripes {
  from { background-position: 0 0; }
  to   { background-position: 8px 0; }
}
.favstrip-stripes {
  background-image: repeating-linear-gradient(
    -45deg,
    rgba(255, 255, 255, 0.06) 0px,
    rgba(255, 255, 255, 0.06) 2px,
    transparent 2px,
    transparent 4px
  );
  animation: favstrip-stripes 0.6s linear infinite;
}
`;

// Runs once, when the strip is first loaded.
if (typeof document !== 'undefined' && !document.getElementById('favstrip-styles')) {
  const el = document.createElement('style');
  el.id = 'favstrip-styles';
  el.textContent = FAVSTRIP_STYLES;
  document.head.appendChild(el);
}
