import { useEffect, useRef } from 'react';

const EDGE = 56; // px from the top or bottom where the list scrolls by itself

/**
 * Drag rows by their grip, with a mouse or a finger. Rows carry data-id, category headings data-cat.
 * The marker is a class on the row, not React state: a list can have thousands of rows.
 */
export function useDragRows(box, onDrop) {
  const drop = useRef(onDrop);
  drop.current = onDrop;
  useEffect(() => {
    const root = box.current;
    if (!root) return undefined;
    let drag = null;

    const mark = (el, after) => {
      drag.over?.classList.remove('tvl-before', 'tvl-after');
      drag.over = el;
      drag.after = after;
      el?.classList.add(after ? 'tvl-after' : 'tvl-before');
    };
    const look = () => {
      const el = document.elementFromPoint(drag.x, drag.y)?.closest('[data-id],[data-cat]');
      if (!el || !root.contains(el) || el === drag.row) return mark(null, false);
      const r = el.getBoundingClientRect();
      return mark(el, el.dataset.cat !== undefined || drag.y > r.top + r.height / 2);
    };
    const scroll = () => {
      if (!drag) return;
      const r = root.getBoundingClientRect();
      const by = drag.y < r.top + EDGE ? -10 : drag.y > r.bottom - EDGE ? 10 : 0;
      if (by) { root.scrollTop += by; look(); }
      drag.frame = requestAnimationFrame(scroll);
    };
    const end = (e) => {
      if (!drag) return;
      const { row, over, after, frame, grip, pointer } = drag;
      cancelAnimationFrame(frame);
      mark(null, false);
      row.classList.remove('tvl-moving');
      drag = null;
      grip.releasePointerCapture?.(pointer);
      if (e?.type !== 'pointerup' || !over) return;
      const id = Number(row.dataset.id);
      drop.current(id, over.dataset.cat !== undefined ? { category: over.dataset.cat } : { target: Number(over.dataset.id), after });
    };
    const down = (e) => {
      const grip = e.target.closest('[data-grip]');
      if (!grip || e.button > 0 || drag) return;
      drag = { grip, row: grip.closest('[data-id]'), pointer: e.pointerId, x: e.clientX, y: e.clientY, over: null, after: false };
      grip.setPointerCapture?.(e.pointerId);
      drag.row.classList.add('tvl-moving');
      drag.frame = requestAnimationFrame(scroll);
    };
    const move = (e) => { if (drag) { drag.x = e.clientX; drag.y = e.clientY; look(); } };
    const key = (e) => { if (e.key === 'Escape' && drag) { e.stopPropagation(); end(); } };

    root.addEventListener('pointerdown', down);
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);
    window.addEventListener('keydown', key, true);
    return () => {
      end();
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', end);
      root.removeEventListener('pointercancel', end);
      window.removeEventListener('keydown', key, true);
    };
  }, [box]);
}
