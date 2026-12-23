import { isCheckWaivedByDispute } from '@lobechat/const/verify';
import type { VerifyCheckItem, VerifyRunMetadata } from '@lobechat/types';

import type { VerifyCheckResultItem, VerifyRunItem } from '@/database/schemas/verify';

export const REPEATED_FAILURE_LIMIT = 2;

type StallRound = Pick<VerifyRunItem, 'createdAt' | 'id' | 'metadata' | 'plan' | 'status'>;
type StallResult = Pick<VerifyCheckResultItem, 'checkItemId' | 'status' | 'verdict'> & {
  metadata?: VerifyCheckResultItem['metadata'];
};

/** Compare rejected criteria, not the reviewer's changing prose or round-local ids. */
export const failureSignature = (round: StallRound, results: StallResult[]): string | undefined => {
  const review = (round.metadata as VerifyRunMetadata | null)?.goalReview;
  const plan = (round.plan ?? []) as VerifyCheckItem[];
  const identity = (id: string) => {
    const item = plan.find((candidate) => candidate.id === id);
    return item?.sourceFlowNode ? item.id : (item?.sourceCriterionId ?? id);
  };
  if (round.status === 'passed') {
    if (review?.status !== 'rejected') return;
    if (review.rejectedChecks?.length) {
      return `review-checks:${[...new Set(review.rejectedChecks.map((check) => identity(check.checkItemId)))].sort().join(',')}`;
    }
    return `review:${review.feedback.trim()}`;
  }
  if (round.status !== 'failed') return;

  const resultByItem = new Map(results.map((result) => [result.checkItemId, result]));
  const open = plan
    .filter((item) => item.required !== false)
    .filter((item) => {
      const result = resultByItem.get(item.id);
      if (result && isCheckWaivedByDispute(result.metadata)) return false;
      return (result?.verdict ?? result?.status) !== 'passed';
    })
    .map((item) => identity(item.id))
    .sort();
  return open.length > 0 ? `checks:${open.join(',')}` : undefined;
};

/** Count settled attempts only; an owner intervention starts a new recovery window. */
export const isVerificationStalled = (
  rounds: { results: StallResult[]; round: StallRound }[],
  since?: Date,
): boolean => {
  const settled = rounds.filter(
    ({ round }) =>
      !!(round.metadata as VerifyRunMetadata | null)?.taskDrivenAt &&
      (!since || new Date(round.createdAt) > since),
  );
  const recent = settled.slice(-REPEATED_FAILURE_LIMIT);
  if (recent.length < REPEATED_FAILURE_LIMIT) return false;
  const signatures = recent.map(({ results, round }) => failureSignature(round, results));
  return signatures.every((signature) => !!signature && signature === signatures[0]);
};
