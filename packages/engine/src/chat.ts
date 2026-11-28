/** Chat reactions (Tate, Nov 28): the usual texting set. One reaction per person per message; tapping it again removes it. */
export const CHAT_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '😡'] as const;
export type ChatReaction = (typeof CHAT_REACTIONS)[number];
