// Map a pixel height to the conventional resolution label that
// matches detectVideoQuality()'s buckets. Used by the player's
// resolution chip — keeps the same vocabulary the live tile uses
// ("4K" / "2K" / "1080p" / "720p" / "480p") for cross-feature
// consistency.
// The picture's class from its frame: a widescreen film has its bars cropped, so
// a 720p file can be 1280×714 and a 1080p one 1920×800. Height alone called the
// first "480p" (2026-11-25); the width says what it really is.
const effectiveHeight = (h, w) => Math.max(h || 0, w ? Math.round((w * 9) / 16) : 0) || null;

const labelForHeight = (h) => {
  if (!h) return '';
  if (h >= 2160) return '4K';
  if (h >= 1440) return '2K';
  if (h >= 1080) return '1080p';
  if (h >= 720) return '720p';
  if (h >= 480) return '480p';
  return `${h}p`;
};

// Short human-readable label for the chip rendered on the player.
// Examples:
//   direct       → "DIRECT"
//   copy         → "TRANSMUX TS→MP4" (or just "TRANSMUX" if no probe)
//   audio_only   → "AUDIO RE-ENCODE"
//   video_only   → "VIDEO RE-ENCODE"
//   full         → "TRANSCODE HEVC→H264"
const formatTierLabel = ({ tier, probe }) => {
  switch (tier) {
    case 'direct':
      return 'DIRECT';
    case 'copy':
      return probe?.container
        ? `TRANSMUX ${String(probe.container).toUpperCase()}→MP4`
        : 'TRANSMUX';
    case 'audio_only':
      return probe?.acodec ? `AUDIO RE-ENC ${String(probe.acodec).toUpperCase()}→AAC` : 'AUDIO RE-ENC';
    case 'video_only':
      return probe?.vcodec ? `VIDEO RE-ENC ${String(probe.vcodec).toUpperCase()}→H264` : 'VIDEO RE-ENC';
    case 'full':
      return 'TRANSCODE';
    default:
      return null;
  }
};

export { labelForHeight, formatTierLabel, effectiveHeight };
