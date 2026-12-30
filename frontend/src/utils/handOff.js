/** Something one page leaves for the next, such as which accounts to show. Read while drawing, then cleared. */
const left = new Map();
export const leave = (key, value) => left.set(key, value);
export const peek = (key) => left.get(key);
export const clear = (key) => left.delete(key);
