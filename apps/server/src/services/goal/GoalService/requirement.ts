import { GOAL_ACCEPTANCE_TASK_TITLE } from '@lobechat/const/goal';
import { TRPCError } from '@trpc/server';

import { AcceptanceModel } from '@/database/models/acceptance';
import { GoalModel } from '@/database/models/goal';
import { GoalGraphModel } from '@/database/models/goalGraph';
import { TaskModel } from '@/database/models/task';
import { VerifyCriterionModel } from '@/database/models/verifyCriterion';

import type { GoalServiceContext } from './types';

/** Revise the live contract atomically without rewriting past verification rounds. */
const updateContract = async (
  ctx: GoalServiceContext,
  goalId: string,
  requirement: string | undefined,
  criteriaIds?: string[],
) =>
  ctx.db.transaction(async (tx) => {
    const goals = new GoalModel(tx, ctx.userId, ctx.workspaceId);
    const previous = await goals.findByIdForUpdate(goalId);
    if (!previous) throw new TRPCError({ code: 'NOT_FOUND', message: 'Goal not found' });
    const requirementChanged = requirement !== undefined && previous.requirement !== requirement;
    if (!requirementChanged && criteriaIds === undefined) return previous;
    if (['achieved', 'failed', 'canceled'].includes(previous.status))
      throw new TRPCError({
        code: 'CONFLICT',
        message: 'Reopen the Goal before revising its acceptance contract.',
      });
    if (
      requirementChanged &&
      previous.config?.acceptance?.criteriaIds?.length &&
      criteriaIds === undefined
    ) {
      throw new TRPCError({
        code: 'CONFLICT',
        message:
          'Update or explicitly confirm the approved criteria for the new requirement, then pass their criteriaIds with this edit. The existing requirement and criteria have not changed.',
      });
    }
    if (criteriaIds?.length) {
      if (new Set(criteriaIds).size !== criteriaIds.length)
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Acceptance criterion IDs must not repeat',
        });
      const criteria = await new VerifyCriterionModel(tx, ctx.userId, ctx.workspaceId).findByIds(
        criteriaIds,
      );
      if (criteriaIds.length !== criteria.length)
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Some acceptance criteria were not found',
        });
    }

    const graphModel = new GoalGraphModel(tx, ctx.userId, ctx.workspaceId);
    const graph = await graphModel.getGraph(goalId);
    if (!graph) throw new TRPCError({ code: 'NOT_FOUND', message: 'Goal not found' });
    const taskModel = new TaskModel(tx, ctx.userId, ctx.workspaceId);
    const unfinished = graph.nodes.filter(
      (node) => node.kind === 'task' && !['resolved', 'retired', 'rejected'].includes(node.status),
    );
    const bound = await taskModel.findByIds(
      unfinished.flatMap((node) => (node.taskId ? [node.taskId] : [])),
    );
    if (
      unfinished.some(
        (node) =>
          node.title === GOAL_ACCEPTANCE_TASK_TITLE &&
          bound.some((task) => task.id === node.taskId && task.status === 'running'),
      )
    ) {
      throw new TRPCError({
        code: 'CONFLICT',
        message: 'Finish or cancel the running Goal acceptance before changing its contract.',
      });
    }

    const requirementUpdatedAt = new Date().toISOString();
    const goal = await goals.update(goalId, {
      ...(requirement === undefined ? {} : { requirement }),
      config: {
        ...previous.config,
        acceptance: {
          ...previous.config?.acceptance,
          ...(criteriaIds === undefined ? {} : { criteriaIds }),
          contractUpdatedAt: requirementUpdatedAt,
        },
      },
    });
    const current = { ...graph, goal: goal! };
    const acceptanceModel = new AcceptanceModel(tx, ctx.userId, ctx.workspaceId);
    const replace = (text: string) =>
      requirementChanged && previous.requirement
        ? text.replaceAll(previous.requirement, requirement!)
        : text;
    for (const node of unfinished) {
      const terminal = node.title === GOAL_ACCEPTANCE_TASK_TITLE;
      const description = node.description ? replace(node.description) : null;
      if (terminal && description !== node.description && description !== null)
        await graphModel.updateNodeDescription(goalId, node.id, description);
      const task = bound.find((item) => item.id === node.taskId);
      if (!task || task.status === 'completed') continue;
      if (task.instruction) {
        const instruction = replace(task.instruction);
        if (instruction !== task.instruction) await taskModel.update(task.id, { instruction });
      }
      await taskModel.addComment({
        authorUserId: ctx.userId,
        content: requirementChanged
          ? `The owner updated the Goal requirement. Use this context for the next attempt; keep this Task's scope and the explicitly approved criteria.\n\n${requirement}`
          : `The owner explicitly updated the Goal acceptance criteria. Use the current Acceptance criteria for the next attempt: ${(criteriaIds ?? []).join(', ')}.`,
        taskId: task.id,
        userId: ctx.userId,
      });
      if (!terminal) continue;
      const acceptance = await acceptanceModel.findBySubject('task', task.id);
      if (!acceptance || acceptance.status === 'accepted') continue;
      await acceptanceModel.update(acceptance.id, {
        config: {
          ...acceptance.config,
          ...(criteriaIds === undefined ? {} : { verifyCriteriaIds: criteriaIds }),
        },
        requirement: ctx.buildTaskAcceptanceRequirement(current, node.title, description),
      });
      await acceptanceModel.patchMetadata(acceptance.id, { requirementUpdatedAt });
    }
    return goal!;
  });

export const updateRequirement = (
  ctx: GoalServiceContext,
  goalId: string,
  requirement: string,
  criteriaIds?: string[],
) => updateContract(ctx, goalId, requirement, criteriaIds);

export const setAcceptanceCriteria = (
  ctx: GoalServiceContext,
  goalId: string,
  criteriaIds: string[],
) => updateContract(ctx, goalId, undefined, criteriaIds);
