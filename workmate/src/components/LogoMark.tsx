// The WORKMATE mark: a "W" whose middle stroke is a clock hand, on forest green.
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="wm-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2f8f5b" />
          <stop offset="1" stopColor="#14482d" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill="url(#wm-g)" />
      <path d="M14 20 L22 46 L32 26 L42 46 L50 20" fill="none" stroke="#ffffff" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="32" cy="26" r="3.2" fill="#3ddc84" />
    </svg>
  );
}
