// Wordmark with a slash through the O of "Freedom", after g0v's slashed O.
// The visible text is the real name, so it reads and copies normally.
export function Wordmark({ name }: { name: string }) {
  const i = name.search(/o/i);
  if (i < 0) return <>{name}</>;
  return (
    <>
      {name.slice(0, i)}
      <span className="slash-o">{name[i]}</span>
      {name.slice(i + 1)}
    </>
  );
}
