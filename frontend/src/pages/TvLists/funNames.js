// Names for a new list: some ready-made, the rest put together from two halves (over 1,000 pairs).
export const READY = [
  'Couch Command', 'Snack Break TV', 'One More Episode', 'Remote Possibility', 'Just Five Minutes', 'Pajama Party', 'The Good Cushion',
  'Blanket Fort TV', 'Nothing Is On', 'Halftime Nachos', 'Do Not Disturb', 'Popcorn Emergency', 'Channel Surf Club', 'Who Has the Remote',
  'Lazy Sunday', 'Extra Butter', 'Still Watching', 'Sofa So Good', 'The Comfy Corner', 'Binge Benders',
];
export const FIRST = [
  'Midnight', 'Turbo', 'Cosmic', 'Velvet', 'Electric', 'Golden', 'Sleepy', 'Rowdy', 'Neon', 'Lucky', 'Grumpy', 'Salty', 'Captain', 'Disco', 'Secret',
  'Mighty', 'Fuzzy', 'Wandering', 'Double', 'Sneaky', 'Royal', 'Dizzy', 'Spicy', 'Retro', 'Laser', 'Barefoot', 'Thunder', 'Jolly', 'Caffeinated', 'Extra Crispy',
];
export const LAST = [
  'Couch', 'Popcorn', 'Nachos', 'Raccoon', 'Llama', 'Waffles', 'Penguin', 'Recliner', 'Tacos', 'Otter', 'Pickle', 'Antenna', 'Hammock', 'Moose', 'Pretzel',
  'Walrus', 'Slippers', 'Badger', 'Noodles', 'Gecko', 'Lounge', 'Pancakes', 'Yeti', 'Beanbag', 'Goose', 'Burrito', 'Matinee', 'Flamingo', 'Marmalade', 'Bandits', 'Theater',
  'Armadillo', 'Hot Dog', 'Channel Club',
];

const pick = (words, random) => words[Math.floor(random() * words.length)];

// Whole numbers below n, not guessable: these end up in passwords.
const below = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;

/** "cosmicotter42": quick to type with a TV remote. */
export function funUsername() {
  const word = (words) => words[below(words.length)].replace(/ /g, '').toLowerCase();
  return `${word(FIRST)}${word(LAST)}${10 + below(90)}`;
}

/** Without letters and digits that look alike. */
export const randomPassword = () => Array.from({ length: 10 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[below(31)]).join('');

/** A name none of `taken` has. After many tries (nearly all used) it adds a number. */
export function funName(taken = [], random = Math.random) {
  const used = new Set(taken.map((n) => String(n).trim().toLowerCase()));
  let name = '';
  for (let i = 0; i < 40; i++) {
    name = random() < 0.25 ? pick(READY, random) : `${pick(FIRST, random)} ${pick(LAST, random)}`;
    if (!used.has(name.toLowerCase())) return name;
  }
  for (let n = 2; ; n++) if (!used.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`;
}
