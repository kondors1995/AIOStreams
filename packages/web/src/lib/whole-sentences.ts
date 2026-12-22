const SENTENCE_END = /[.!?…]["'”’)]*(?=\s+["'“‘(]?\p{Lu})/gu;

/** An initial's or a title's full stop. */
const ABBREVIATED =
  /(?:^|[^\p{L}])(?:\p{Lu}|Dr|Mr|Mrs|Ms|St|Jr|Sr|Lt|Sgt|Capt|Col|Gen|Prof|Rev|vs)\.$/u;

/** Shorter than this, a sentence tells too little alone. */
const LEAST = 50;

/** As many of `text`'s sentences as `most` characters hold, or all of it where not even the first does. */
export function wholeSentences(text: string, most: number): string {
  if (text.length <= most) return text;
  let end = 0;
  for (const match of text.matchAll(SENTENCE_END)) {
    const at = match.index + match[0].length;
    if (at > most) break;
    if (!ABBREVIATED.test(text.slice(0, at))) end = at;
  }
  return end < LEAST ? text : text.slice(0, end);
}
