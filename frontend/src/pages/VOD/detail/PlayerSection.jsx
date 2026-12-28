import React from 'react';

// The trailer, played on the title page. Playing a copy opens the Guru player
// over the page instead (./guru/GuruPlayer.jsx, 2026-11-26).
const PlayerSection = ({ playerSectionRef, trailerYtId, setTrailerYtId }) => (
  <div ref={playerSectionRef} className="mt-6 scroll-mt-4">
    <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-slate-800 bg-black">
      <iframe
        key={trailerYtId}
        title="Trailer"
        src={`https://www.youtube-nocookie.com/embed/${trailerYtId}?autoplay=1&rel=0&modestbranding=1`}
        allow="autoplay; encrypted-media; picture-in-picture"
        allowFullScreen
        className="absolute inset-0 h-full w-full"
        frameBorder="0"
      />
    </div>
    <div className="mt-2 flex justify-end">
      <button
        type="button"
        onClick={() => setTrailerYtId(null)}
        className="text-[13px] font-semibold text-white/60 transition hover:text-white"
      >
        Close trailer
      </button>
    </div>
  </div>
);

export default PlayerSection;
