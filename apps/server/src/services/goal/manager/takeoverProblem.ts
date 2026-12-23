import { createHash } from 'node:crypto';

import type { GoalGraphSnapshot, GoalManagerState } from '@lobechat/types';

export interface GoalTakeoverProblem {
  kind?: GoalManagerState['problemKind'];
  reason: string;
  taskId?: string;
}

/** Owner answers and requirement edits invalidate a previous recovery diagnosis. */
export const problemKey = (problem: GoalTakeoverProblem, graph?: GoalGraphSnapshot) => {
  const base = `${problem.taskId ?? 'goal'}::${problem.reason}`;
  if (!graph) return base;
  const source = graph.nodes.find((node) => node.taskId === problem.taskId);
  const gateIds = new Set(
    graph.edges
      .filter((edge) => edge.sourceNodeId === source?.id && edge.kind === 'leads_to')
      .map((edge) => edge.targetNodeId),
  );
  const answers = graph.decisions
    .filter((decision) => decision.status === 'resolved' && gateIds.has(decision.nodeId))
    .map(({ id, resolvedOptionId, resolution }) => ({ id, resolvedOptionId, resolution }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const revision = createHash('sha256')
    .update(
      JSON.stringify({
        answers,
        acceptance: graph.goal.config?.acceptance,
        requirement: graph.goal.requirement,
      }),
    )
    .digest('hex');
  return `${base}::${revision}`;
};

export const answeredProblem = (state?: GoalManagerState) =>
  state?.consumed && state.problem && state.submitted
    ? { ask: state.submitted.ask, key: state.problem, reason: state.submitted.reason }
    : undefined;
