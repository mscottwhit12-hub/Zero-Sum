/**
 * End-of-night awards (Tate, Nov 27). Bragging rights only: no gold.
 *  - Trophies: 1st / 2nd / 3rd by final gold (the finale podium).
 *  - Voted: players vote in Q4 (opens at Q4 start, up to awards.voteMinutes); they see a prompt, never the name.
 *  - GM: a GM picks the winner on the Awards screen.
 * Names, prompts and GM hints are player-facing words: they live in copy/en.json under `awards.<id>`.
 */
export type AwardKind = 'trophy' | 'vote' | 'gm';
export interface AwardDef {
  id: string;
  kind: AwardKind;
}

export const AWARDS: AwardDef[] = [
  { id: 'gold-1', kind: 'trophy' },
  { id: 'gold-2', kind: 'trophy' },
  { id: 'gold-3', kind: 'trophy' },
  { id: 'kool-aid', kind: 'vote' },
  { id: 'sotu-clap', kind: 'vote' },
  { id: 'grifter', kind: 'vote' },
  { id: 'flock-off', kind: 'vote' },
  { id: 'altman-husband', kind: 'gm' },
  { id: 'jd-guy', kind: 'gm' },
  { id: 'board-game-lying', kind: 'gm' },
  { id: 'jensen-huang', kind: 'gm' },
];
export const VOTE_AWARDS = AWARDS.filter((a) => a.kind === 'vote').map((a) => a.id);
export const GM_AWARDS = AWARDS.filter((a) => a.kind === 'gm').map((a) => a.id);
export const awardDef = (id: string) => AWARDS.find((a) => a.id === id);

/** Votes per player for one award, and who leads (several when tied; none when nobody voted). */
export function tallyAward(votes: { awardId: string; targetId: number }[], awardId: string): { counts: Map<number, number>; top: number[]; max: number } {
  const counts = new Map<number, number>();
  for (const v of votes) if (v.awardId === awardId) counts.set(v.targetId, (counts.get(v.targetId) ?? 0) + 1);
  const max = Math.max(0, ...counts.values());
  const top = max ? [...counts].filter(([, c]) => c === max).map(([id]) => id).sort((a, b) => a - b) : [];
  return { counts, top, max };
}
