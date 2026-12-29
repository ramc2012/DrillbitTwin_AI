import { useEffect, useRef, useState } from 'react';

/** The pixel size of an element, for drawings whose text must not stretch with the panel. */
export function useBox(w, h) {
    const ref = useRef(null);
    const [box, setBox] = useState([w, h]);
    useEffect(() => {
        const watch = new ResizeObserver(([entry]) => { const { width, height } = entry.contentRect; if (width > 40 && height > 40) setBox([Math.round(width), Math.round(height)]); });
        if (ref.current) watch.observe(ref.current);
        return () => watch.disconnect();
    }, []);
    return [ref, ...box];
}
