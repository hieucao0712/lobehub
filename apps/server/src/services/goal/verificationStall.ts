import { AcceptanceModel } from '@/database/models/acceptance';
import { VerifyCheckResultModel } from '@/database/models/verifyCheckResult';
import { VerifyRunModel } from '@/database/models/verifyRun';
import type { LobeChatDatabase } from '@/database/type';

import { roundsForRequirement } from '../verify/requirementRounds';
import { isVerificationStalled, REPEATED_FAILURE_LIMIT } from './verificationFailure';

export {
  failureSignature,
  isVerificationStalled,
  REPEATED_FAILURE_LIMIT,
} from './verificationFailure';

/** Reads the Task's acceptance rounds and applies {@link isVerificationStalled}. */
export const readVerificationStall = async (
  db: LobeChatDatabase,
  owner: { userId: string; workspaceId?: string },
  taskId: string,
  since?: Date,
): Promise<boolean> => {
  const acceptance = await new AcceptanceModel(db, owner.userId, owner.workspaceId).findBySubject(
    'task',
    taskId,
  );
  if (!acceptance) return false;
  const runs = await new VerifyRunModel(db, owner.userId, owner.workspaceId).listByAcceptance(
    acceptance.id,
  );
  if (runs.length < REPEATED_FAILURE_LIMIT) return false;
  const results = await new VerifyCheckResultModel(db, owner.userId, owner.workspaceId).listByRuns(
    runs.map((run) => run.id),
  );
  return isVerificationStalled(
    roundsForRequirement(runs, acceptance.metadata).map((round) => ({
      results: results.filter((result) => result.verifyRunId === round.id),
      round,
    })),
    since,
  );
};
