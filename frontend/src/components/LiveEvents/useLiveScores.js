import { useState, useEffect } from 'react';
import apiClient from '../../utils/apiClient';

/**
 * Scores by event id, loaded once.
 */
export default function useLiveScores() {
  const [liveScores, setLiveScores] = useState({}); // Map of event_id -> score data

  // Fetch live scores on mount only (ticker handles polling)
  useEffect(() => {
    let ignore = false;

    const fetchLiveScores = async () => {
      try {
        const response = await apiClient.get('/live-scores/all');
        if (!ignore && response.data.success && response.data.scores) {
          const scoresMap = {};
          response.data.scores.forEach(score => {
            scoresMap[score.event_id] = score;
          });
          setLiveScores(scoresMap);
        }
      } catch (err) {
        if (!ignore) {
          console.error('Error fetching live scores:', err);
        }
      }
    };

    fetchLiveScores();

    return () => {
      ignore = true;
    };
  }, []);

  return { liveScores };
}
