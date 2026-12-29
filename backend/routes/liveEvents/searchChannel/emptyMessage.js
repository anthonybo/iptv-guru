/** Why a search ended with nothing, in words for the user. */
function emptyMessage({ totals, searchQuery, minHeight }) {
  // Build informative error message
  let errorMessage;
  if (totals.lowQuality > 0 && minHeight > 0) {
    errorMessage = `Tested ${totals.tested} channels matching "${searchQuery}" - ${totals.lowQuality} were working but below ${minHeight}p quality`;
  } else if (totals.tested === 0 && totals.matched > 0) {
    // We had candidates but none passed the relevance filter. Make that
    // explicit so the user can tell "nothing is live under this name"
    // apart from "everything that matched looked like a false positive".
    errorMessage = `${totals.matched} channels had "${searchQuery}" in their name, but none looked like a real match for this event`;
  } else if (totals.epgAvailable >= 3 && totals.epgConfirmed === 0) {
    // We tried channels but none of the ones with EPG data were
    // actually airing this game — that's a strong signal the game
    // isn't on TV right now (may have ended, not started, or isn't
    // broadcast in this region). Distinct from "all streams dead".
    errorMessage =
      `This game doesn't appear to be airing right now — ` +
      `checked ${totals.epgAvailable} channels with program data and none are showing "${searchQuery}". ` +
      `Try "Find Different Game" instead.`;
  } else {
    errorMessage = `Tested ${totals.tested} of ${totals.matched} channels matching "${searchQuery}" but none were working`;
    if (totals.epgAvailable > 0) {
      errorMessage += ` (${totals.epgConfirmed}/${totals.epgAvailable} channels had program data confirming the match)`;
    }
  }

  return errorMessage;
}

module.exports = { emptyMessage };
