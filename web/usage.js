// Counts are disjoint. A cache hit is counted once, at read time.
export function tokenCount(tokens) {
  return tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;
}

export function tokenLabel(tokens) {
  return `${tokenCount(tokens).toLocaleString()} tokens${tokens.final ? '' : ' so far'}`;
}

export function tokenDetails(tokens) {
  return [`${tokens.input.toLocaleString()} uncached input`, `${tokens.output.toLocaleString()} output`,
    `${tokens.cacheRead.toLocaleString()} cache read`, `${tokens.cacheWrite.toLocaleString()} cache write`].join(' · ');
}
