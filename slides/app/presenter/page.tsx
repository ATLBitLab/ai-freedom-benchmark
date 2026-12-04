import type { Metadata } from "next";
import { Deck } from "../../components/Deck";
import { renderDeck } from "../../lib/render";

export const metadata: Metadata = { title: "Presenter · AI Freedom Benchmark slides" };

export default function Presenter() {
  const { nodes, meta } = renderDeck();
  return <Deck slides={nodes} meta={meta} presenter />;
}
