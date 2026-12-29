import { useCallback, useState } from 'react';

/** Drag-and-drop tile reordering: which tile is being dragged, and where each one sits. */
export default function useTileOrder(streams) {
  const [activeId, setActiveId] = useState(null);
  const [streamOrder, setStreamOrder] = useState({});

  const handleDragStart = useCallback((event) => { setActiveId(event.active.id); }, []);
  const handleDragEnd = useCallback((event) => {
    const { active, over } = event;
    setActiveId(null);
    if (over && active.id !== over.id) {
      setStreamOrder((currentOrder) => {
        const streamKeys = streams.map((s) => `${s.sourceId}_${s.id}_${s._refreshKey || ''}`);
        const getOrder = (key) => currentOrder[key] ?? streamKeys.indexOf(key);
        const activeOrder = getOrder(active.id);
        const overOrder = getOrder(over.id);
        const newOrder = {};
        streamKeys.forEach((key) => {
          const currentKeyOrder = getOrder(key);
          if (key === active.id) newOrder[key] = overOrder;
          else if (activeOrder < overOrder)
            newOrder[key] = (currentKeyOrder > activeOrder && currentKeyOrder <= overOrder)
              ? currentKeyOrder - 1 : currentKeyOrder;
          else
            newOrder[key] = (currentKeyOrder >= overOrder && currentKeyOrder < activeOrder)
              ? currentKeyOrder + 1 : currentKeyOrder;
        });
        return newOrder;
      });
    }
  }, [streams]);

  return { activeId, streamOrder, handleDragStart, handleDragEnd };
}
