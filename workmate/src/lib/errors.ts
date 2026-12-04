const MESSAGES: Record<string, string> = {
  ALREADY_CLOCKED_IN: "You're already clocked in.",
  NOT_CLOCKED_IN: "You're not clocked in.",
  ALREADY_ON_BREAK: "You're already on a break.",
  NOT_ON_BREAK: "You're not on a break.",
  OVERLAPPING_SHIFT: "This overlaps another shift. Edit or delete that shift first.",
  OVERLAPPING_BREAKS: "Two of the breaks overlap.",
  BREAK_OUTSIDE_SHIFT: "Breaks must fall inside the shift's start and end times.",
  INVALID_BREAK: "Each break needs a start and an end after it.",
  STALE_VERSION: "This shift changed on another device. It has been reloaded — review it and try again.",
  SHIFT_NOT_FOUND: "That shift no longer exists.",
  INVALID_TIMES: "The end time must be after the start time.",
  FUTURE_SHIFT: "Shifts can't be in the future.",
  INVALID_RATE: "Enter a valid hourly rate.",
  USE_CLOCK_OUT: "An active shift is ended with Clock Out.",
  INVALID_TIME_ZONE: "That time zone isn't recognised.",
  NOT_AUTHENTICATED: "Your session expired. Please sign in again.",
  REQUEST_ID_CONFLICT: "Request conflict. Please try again.",
  shifts_max_length: "A shift can't be longer than 7 days.",
};

export function friendlyError(e: unknown): string {
  const msg = typeof e === "string" ? e : (e as { message?: string })?.message ?? "";
  for (const [code, text] of Object.entries(MESSAGES)) if (msg.includes(code)) return text;
  if (/JWT|jwt|401/.test(msg)) return MESSAGES.NOT_AUTHENTICATED;
  if (isNetworkError(e)) return "No connection to the server.";
  return msg || "Something went wrong.";
}

export function isNetworkError(e: unknown): boolean {
  const msg = typeof e === "string" ? e : (e as { message?: string })?.message ?? "";
  return /Failed to fetch|NetworkError|Load failed|network|ERR_INTERNET|timed out|fetch failed/i.test(msg);
}
