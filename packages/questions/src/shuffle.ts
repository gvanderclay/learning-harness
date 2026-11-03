export function seededRandom(seed: string): () => number {
  let hash = 2_166_136_261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16_777_619);
  }
  let state = hash >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d_2b_79_f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function shuffleOptions<T>(options: readonly T[], seed: string): T[] {
  const out = [...options];
  const random = seededRandom(seed);
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const left = out.slice(i, i + 1);
    const right = out.slice(j, j + 1);
    out.splice(i, 1, ...right);
    out.splice(j, 1, ...left);
  }
  return out;
}
