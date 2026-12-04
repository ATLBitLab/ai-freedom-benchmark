// Wordmark: the word "Freedom" (自由 in Chinese) sits on a redaction bar that has slid
// down off the word, ending in a vermilion selection handle, the same handle as the
// home collage. The visible text is the real name, so it reads and copies normally.
export function Wordmark({ name }: { name: string }) {
  const parts = name.split(/(freedom|自由)/i);
  if (parts.length < 3) return <>{name}</>;
  return (
    <>
      {parts[0]}
      <span className="wm-word">{parts[1]}</span>
      {parts.slice(2).join("")}
    </>
  );
}
