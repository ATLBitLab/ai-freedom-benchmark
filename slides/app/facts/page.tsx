import type { Metadata } from "next";
import { buildFacts } from "../../lib/facts";

export const metadata: Metadata = { title: "Facts · AI Freedom Benchmark slides" };

/** Every {{key}} the deck can use, with its current value and source. */
export default function Facts() {
  const facts = buildFacts();
  return (
    <main className="facts-page">
      <h1>Deck facts</h1>
      <p className="note">
        Write <code>{"{{key}}"}</code> in <code>slides/deck.md</code>. Values are read from <code>results/</code> at build time; an unknown
        key fails the build.
      </p>
      <table>
        <thead>
          <tr><th>Key</th><th>Value</th><th>From</th></tr>
        </thead>
        <tbody>
          {Object.entries(facts).map(([k, f]) => (
            <tr key={k}>
              <td><code>{k}</code></td>
              <td className="num">{f.text}</td>
              <td className="note">{f.from}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
