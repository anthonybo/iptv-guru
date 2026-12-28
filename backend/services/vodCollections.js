/**
 * Hand-picked rows for Movies & TV (2026-11-26). A collection is a list of
 * titles, matched exactly, not a keyword search: "patrol" alone would bring in
 * PAW Patrol and Doom Patrol.
 *
 * Cop shows: real police, trooper, border and jail series (ride-alongs, body
 * cams, live patrols), researched 2026-11-26 from Wikipedia's Live PD / On
 * Patrol: Live / Cops pages, Ranker's "shows like Cops", A&E and ID listings,
 * plus the ones found on the user's accounts. Add a title here to add it.
 */
const COLLECTIONS = {
  // Stand-up specials (2026-11-26), from the providers' own stand-up categories (a topic in
  // services/vodServiceRows.js, refreshed every 6 h), so new specials arrive by themselves.
  // Comedy only: one provider files documentaries and concerts in the same category.
  standup: {
    name: 'Stand-up comedy',
    kind: 'movie',
    note: 'Newest specials first',
    topic: 'Stand-up comedy',
    sort: 'newest',
  },
  cops: {
    name: 'Cop shows',
    kind: 'series',
    note: 'Patrols, troopers, body cams and jails',
    titles: [
      // US live and patrol
      'Cops', 'Cops Reloaded', 'Live PD', 'Live PD: Police Patrol', 'Live PD: Women on Patrol', 'Live PD Presents: Women on Patrol',
      'Live PD: Florida Heat', 'Live PD: Wanted', 'Live PD: Rewind', 'PD Cam', 'On Patrol: Live', 'On Patrol: First Shift', 'On Patrol: Live (Encore)',
      'Crime Cam 24/7', 'Police POV', 'Police Stop!', 'Real Life Cops', 'Ride Along', 'Bait Car', 'Southern Justice', 'Boston\'s Finest',
      'All Access PD: Grand Rapids', 'K9 PD with Jim Belushi', 'Navajo Police: Class 57', 'Swamp Patrol', 'Chopper Cops', 'Top Cops',
      'World\'s Wildest Police Videos', 'Police Videos', 'Real Stories of the Highway Patrol',
      // body cams
      'Body Cam', 'Body Cam: On the Scene', 'Caught on Bodycam', 'Caught on Camera', 'Behind Bars: Officer Cam',
      // troopers, sheriffs, wardens
      'Alaska State Troopers', 'Alaska PD', 'Alaska Troopers', 'Texas Highway Patrol', 'Arizona Highway Patrol', 'Highway Patrol',
      'Kentucky Fried Cops', 'North Woods Law', 'Lone Star Law', 'Rugged Justice', 'Wildlife Troopers', 'Northwoods Law', 'Ozark Law',
      'Police Women of Broward County', 'Police Women of Maricopa County', 'Police Women of Memphis', 'Police Women of Dallas', 'Police Women of Cincinnati',
      // SWAT and detectives on the job
      'Dallas SWAT', 'Detroit SWAT', 'Kansas City SWAT', 'SWAT USA', 'The First 48', 'After the First 48', 'The First 48 Presents: Homicide Squad Atlanta',
      'Homicide Squad Atlanta', 'Interrogation Raw', 'The Interrogation Room', 'Interrogation Cam', 'Nightwatch',
      // border
      'Border Wars', 'Border Security: America\'s Front Line', 'Border Security: Canada\'s Front Line', 'Border Security: Australia\'s Front Line',
      'Border Security', 'Border Force: America\'s Gatekeepers', 'To Catch a Smuggler', 'Border Patrol', 'Homeland Security USA',
      // jails
      'Jail', 'Jail: Big Texas', 'Jail: Las Vegas', 'Las Vegas Jailhouse', 'Jailbirds', 'Jailbirds New Orleans', '60 Days In', 'Lockup',
      'Lockup: Extended Stay', 'Lockup: Raw', 'Late Night Lockup', 'Fugitives Caught on Tape', 'Behind Bars: Rookie Year', 'Unlocked: A Jail Experiment', 'Inside the Jail',
      // UK, Australia, New Zealand, Canada
      'Police Interceptors', 'Police Interceptors: Pursuit and Capture', 'Motorway Cops', 'Traffic Cops', 'All New Traffic Cops', 'Road Wars',
      'Brit Cops', 'Brit Cops: Frontline Crime UK', 'Cops UK: Bodycam Squad', 'Police Camera Action!', 'Police Camera Action', 'Police 24/7',
      'Night Cops', 'Street Cops', 'Car Wars', 'Cops with Cameras', '24 Hours in Police Custody', 'Our Cops in the North', 'Harbour Cops',
      'Gold Coast Cops', 'Beach Cops', 'RBT', 'Highway Cops', 'Police Ten 7', 'Motorway Patrol', 'Border Patrol NZ',
      'Stop! Police', 'Send in the Dogs', 'Emergency Response Teams', 'The Force: Behind the Line',
    ],
  },
};

// A title as providers write it, reduced to compare: "EN - Cops (1989)" -> "cops",
// "Border Security: America's Front Line" -> "border security america s front line".
const NORMALIZE_SQL = (col) => `btrim(regexp_replace(regexp_replace(regexp_replace(lower(${col}), '^[a-z]{2,3} ?[-|:] ', ''), '\\s*[\\(\\[\\{]\\d{4}(\\s*-\\s*\\d{4})?[\\)\\]\\}]\\s*$', ''), '[^a-z0-9]+', ' ', 'g'))`;
const normalize = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Shows only (no dramas, comedies or cartoons that share a name), unless also tagged as reality or documentary.
const REAL = `(c.genres IS NULL OR c.genres && ARRAY['Documentary','Reality','Reality-TV','News']::text[] OR NOT c.genres && ARRAY['Drama','Comedy','Animation','Family','Kids','Western','Science Fiction']::text[])`;

/** SQL for "in this collection" (pushes its params), or null for an unknown id. */
function collectionClause(id, kind, params) {
  const c = COLLECTIONS[id];
  if (!c || c.kind !== kind) return null;
  if (c.topic) {
    params.push(kind, c.topic);
    return `(c.dedup_key IN (SELECT dedup_key FROM vod_service_titles WHERE user_id = $1 AND kind = $${params.length - 1} AND service = $${params.length})
      AND (c.genres IS NULL OR cardinality(c.genres) = 0 OR c.genres @> ARRAY['Comedy']::text[]))`;
  }
  params.push(c.titles.map(normalize));
  return `(${NORMALIZE_SQL('c.title')} = ANY($${params.length}::text[]) AND ${REAL})`;
}

module.exports = { COLLECTIONS, collectionClause, NORMALIZE_SQL };
