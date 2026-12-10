export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <path d="M16 3c4.6 6.3 7.6 10 7.6 14.2a7.6 7.6 0 1 1-15.2 0C8.4 13 11.4 9.3 16 3z" fill="var(--crimson)" />
      <path d="M12.4 18.2c.3 1.9 1.6 3.2 3.6 3.5" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" fill="none" opacity="0.85" />
    </svg>
  );
}
