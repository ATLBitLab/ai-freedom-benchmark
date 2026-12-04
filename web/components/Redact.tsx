// "Ink & archive": a black redaction bar over text that lifts on hover, focus or tap.
// The text is always in the DOM, so screen readers and search read it; the bar is decoration.
export function Redact({ children, lang, className }: { children: React.ReactNode; lang?: string; className?: string }) {
  return (
    <span className={`redact${className ? ` ${className}` : ""}`} tabIndex={0} lang={lang}>
      <span className="redact-text">{children}</span>
    </span>
  );
}
