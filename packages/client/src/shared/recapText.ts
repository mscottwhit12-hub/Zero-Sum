/** Finale slide words, shared by the TV finale and the phone's smaller copy. */
import { t } from './copy';
import { goldTv } from './format';
import type { RecapSlide } from './types';

/** The slide's heading: an award's name, else the recap title. */
export const slideTitle = (x: RecapSlide) => (x.id === 'award' ? t(`awards.${x.awardId}.name`) : t(`tv.recap.${x.id}`));

/** The slide's sentence (empty for slides drawn as pictures only). */
export function slideBody(x: RecapSlide, name: (id: number) => string): string {
  switch (x.id) {
    case 'top_trade':
    case 'best_investment':
      return t(`tv.recap.${x.id}_body`, { player: name(x.playerId), ticker: x.ticker, gold: goldTv(x.profitH) });
    case 'worst_investment':
      return t('tv.recap.worst_investment_body', { player: name(x.playerId), ticker: x.ticker, gold: goldTv(-x.profitH) });
    case 'most_predicted':
      return t('tv.recap.most_predicted_body', { player: name(x.playerId), votes: x.votes });
    case 'long_reigns':
      return t('tv.recap.long_reigns_body', { count: x.count });
    case 'mood':
      return t('tv.recap.mood_body', { cheeriest: name(x.cheeriest), moodiest: name(x.moodiest) });
    case 'espionage':
      return t('tv.recap.espionage_body', { sent: x.sent, accepted: x.accepted, completed: x.completed, exposed: x.exposed });
    case 'minter':
      return t('tv.recap.minter_body', { player: name(x.playerId), minted: x.minted.toLocaleString() });
    case 'award':
      return x.votes == null ? t('tv.recap.award_gm') : x.votes === 1 ? t('tv.recap.award_vote_one') : t('tv.recap.award_votes', { votes: x.votes });
    default:
      return '';
  }
}

/** Where the finale is at `el` seconds in: phase, podium places revealed, and the slide showing. */
export function finalePhase(f: { podium: unknown[]; slides: RecapSlide[]; timing: { collapseSeconds: number; podiumStepSeconds: number; recapSlideSeconds: number } }, el: number) {
  const total = f.timing.collapseSeconds + 3 * f.timing.podiumStepSeconds + f.slides.length * f.timing.recapSlideSeconds;
  const podiumAt = f.timing.collapseSeconds;
  const slidesAt = podiumAt + 3 * f.timing.podiumStepSeconds;
  const phase = el < podiumAt ? 'collapse' : el < slidesAt ? 'podium' : el < total ? 'recap' : 'done';
  const revealed = phase === 'collapse' ? 0 : phase === 'podium' ? Math.min(3, 1 + Math.floor((el - podiumAt) / f.timing.podiumStepSeconds)) : 3;
  const index = phase === 'recap' ? Math.floor((el - slidesAt) / f.timing.recapSlideSeconds) : -1;
  return { total, phase, revealed, index, slide: index >= 0 ? (f.slides[index] ?? null) : null };
}
