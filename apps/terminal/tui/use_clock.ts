import { useEffect, useState } from "react";

/** Refresh a mounted screen once a second and expose the timestamp to screens that display it. */
export function useClock(initialTime = 0): number {
  const [now, setNow] = useState(initialTime);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
