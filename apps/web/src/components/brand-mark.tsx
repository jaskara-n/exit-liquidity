/** The app mark: a value bar stepping down to what you'd actually get. SVG, no glyphs. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" className={className} aria-hidden focusable="false">
      <rect width="28" height="28" rx="8" fill="var(--ui-accent)" />
      <path d="M8 7.5h5v13H8z" fill="var(--ui-accent-fg)" opacity="0.35" />
      <path d="M15 12.5h5v8h-5z" fill="var(--ui-accent-fg)" />
      <path d="M7 20.5h14" stroke="var(--ui-accent-fg)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
