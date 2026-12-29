import { useState, useEffect } from 'react';
import { getMultiviewStreams } from '../../utils/multiviewManager';

/**
 * The streams on the Multi-View wall, kept current as the wall changes.
 */
export default function useMultiviewStreams() {
  const [multiviewUpdateTrigger, setMultiviewUpdateTrigger] = useState(0);
  const [multiviewStreams, setMultiviewStreams] = useState([]);

  // Load multiview streams on mount and when updated
  useEffect(() => {
    let ignore = false;

    const loadMultiviewStreams = async () => {
      try {
        const streams = await getMultiviewStreams();
        if (!ignore) {
          setMultiviewStreams(streams);
        }
      } catch (error) {
        if (!ignore) {
          console.error('Failed to load multiview streams:', error);
          // Fail silently for multiview status (non-critical feature)
          setMultiviewStreams([]);
        }
      }
    };

    loadMultiviewStreams();

    return () => {
      ignore = true;
    };
  }, [multiviewUpdateTrigger]);

  // Listen for multiview updates to refresh badge colors
  useEffect(() => {
    const handleMultiviewUpdate = () => {
      setMultiviewUpdateTrigger(prev => prev + 1);
    };

    window.addEventListener('multiviewUpdate', handleMultiviewUpdate);

    return () => {
      window.removeEventListener('multiviewUpdate', handleMultiviewUpdate);
      window.removeEventListener('storage', handleMultiviewUpdate);
    };
  }, []);

  return { multiviewStreams };
}
