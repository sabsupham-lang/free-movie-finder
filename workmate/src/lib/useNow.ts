"use client";
import { useEffect, useState } from "react";

/** Current time (corrected by `offsetMs` to the server clock), refreshed every `everyMs`. */
export function useNow(offsetMs = 0, everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now() + offsetMs);
  useEffect(() => {
    setNow(Date.now() + offsetMs);
    const id = setInterval(() => setNow(Date.now() + offsetMs), everyMs);
    const vis = () => setNow(Date.now() + offsetMs);
    document.addEventListener("visibilitychange", vis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [offsetMs, everyMs]);
  return now;
}
