import type { AcceptanceMetadata } from '@lobechat/types';

/** Older rounds remain historical evidence, not the contract for a revised requirement. */
export const roundsForRequirement = <T extends { createdAt: Date | string }>(
  rounds: T[],
  metadata?: AcceptanceMetadata | null,
): T[] => {
  const cutoff = metadata?.requirementUpdatedAt;
  if (!cutoff) return rounds;
  const timestamp = Date.parse(cutoff);
  if (!Number.isFinite(timestamp)) return rounds;
  return rounds.filter((round) => new Date(round.createdAt).getTime() >= timestamp);
};
