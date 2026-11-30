import { useCallback, useEffect, useState } from "react";

/** Counts down to a wall-clock time, so a throttled background tab or a page refresh stays accurate. */
export function useCountdown(initialTarget = 0) {
  const [target, setTarget] = useState(initialTarget);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (target <= Date.now()) return;
    setNow(Date.now());
    const handle = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= target) clearInterval(handle);
    }, 250);
    return () => clearInterval(handle);
  }, [target]);

  const startIn = useCallback((seconds: number) => setTarget(Date.now() + seconds * 1000), []);
  return { remaining: Math.max(0, Math.ceil((target - now) / 1000)), startIn };
}
