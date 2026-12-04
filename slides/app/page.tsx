import { Deck } from "../components/Deck";
import { renderDeck } from "../lib/render";

export default function Page() {
  const { nodes, meta } = renderDeck();
  return <Deck slides={nodes} meta={meta} />;
}
