// New tokens only. An agent rereads its whole conversation at every step, so cache reads would bury the real work.
export function tokenCount(tokens) {
  return tokens.input + tokens.output + tokens.cacheWrite;
}

export function tokenLabel(tokens) {
  return `${tokenCount(tokens).toLocaleString()} new tokens${tokens.final ? '' : ' so far'}`;
}

export function tokenDetails(tokens) {
  return [`${tokens.input.toLocaleString()} uncached input`, `${tokens.output.toLocaleString()} output`,
    `${tokens.cacheWrite.toLocaleString()} cache write`, `${(tokens.cacheRead || 0).toLocaleString()} cache read`].join(' · ');
}
