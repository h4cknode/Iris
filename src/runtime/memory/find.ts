/**
 * Finding in the topics: the pieces that best answer the words asked for, best first. Nothing is
 * kept for it. The topics are plain files, read whole and ranked each time: no index to fall out
 * of step with what a person wrote in them, and no model of a provider to turn words into numbers.
 */
import type { Piece } from "./stores.ts";

// How much a word that comes often in a piece still adds, and how much a long piece is held back.
const K = 1.2;
const B = 0.75;

/** The words of a text as a search compares them: no capitals, no accents, no punctuation. */
export function tokens(text: string): string[] {
  const plain = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return plain.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== "");
}

/**
 * Rank `pieces` against `words`, and hand back the best `most`. A word counts where a word of
 * the piece begins with it, so that "contract" finds "contracts". A piece is found by its text,
 * its key, the other words it was given and the name of its topic.
 */
export function ranked(pieces: readonly Piece[], words: readonly string[], most: number): Piece[] {
  const asked = [...new Set(words.flatMap(tokens))];
  const docs = pieces.map((piece) => {
    const beside = [piece.entry?.key ?? "", piece.entry?.also ?? "", piece.topic].join(" ");
    return tokens(`${piece.text} ${beside}`);
  });
  const mean = docs.reduce((sum, doc) => sum + doc.length, 0) / Math.max(docs.length, 1);
  const scores = docs.map(() => 0);
  for (const word of asked) {
    const counts = docs.map((doc) => doc.filter((each) => each.startsWith(word)).length);
    const holding = counts.filter((count) => count > 0).length;
    if (holding === 0) continue;
    // A word few pieces hold says more than one they all hold.
    const rare = Math.log(1 + (docs.length - holding + 0.5) / (holding + 0.5));
    counts.forEach((count, index) => {
      const length = (docs[index]?.length ?? 0) / Math.max(mean, 1);
      scores[index] = (scores[index] ?? 0) + rare * (count * (K + 1)) / (count + K * (1 - B + B * length));
    });
  }
  // What no longer holds is still found, after what does.
  const order = pieces.map((piece, index) =>
    ({ piece, score: (scores[index] ?? 0) * (piece.entry?.until ? 0.5 : 1) }));
  return order.filter((each) => each.score > 0).sort((one, other) => other.score - one.score)
    .slice(0, most).map((each) => each.piece);
}
