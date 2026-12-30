/**
 * What a page last showed, kept while the app is open: coming back to the page shows that at once
 * and brings it up to date, instead of an empty page with a spinner. Emptied on sign-in and sign-out.
 */
const kept = new Map();
export const last = (key) => kept.get(key) ?? null;
export const keep = (key, value) => { kept.set(key, value); return value; };
export const forgetAll = () => kept.clear();
