// @vitest-environment node
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { AgentOperationModel } from '@/database/models/agentOperation';
import { GoalModel } from '@/database/models/goal';
import {
  agentOperations,
  agents,
  goalEdges,
  goalEvents,
  goalNodes,
  goals,
  messages,
  topics,
  users,
} from '@/database/schemas';
import { AiAgentService } from '@/server/services/aiAgent';
import { TopicStartReservationError } from '@/server/services/aiAgent/topicStartReservation';

import { GoalService } from './index';
import { GoalManagerService } from './manager';
import { BUSY_TOPIC_TIMEOUT_MS } from './manager/busyTopic';
import * as scheduler from './scheduler';

vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: () => db }));

const db = await getTestDB();
const userId = 'goal-stranded-turn-user';
const agentId = 'goal-stranded-turn-agent';
const service = () => new GoalService(db, userId);
const model = () => new GoalModel(db, userId);

/** Rewrite the claimed turn's receipt, e.g. to age it past a timeout. */
const editReceipt = async (goalId: string, patch: Record<string, unknown>) => {
  const goal = await model().findById(goalId);
  const config = goal!.config!;
  await db
    .update(goals)
    .set({ config: { ...config, managerState: { ...config.managerState!, ...patch } } })
    .where(eq(goals.id, goalId));
};
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60_000).toISOString();

const managedGoal = async () => {
  const graph = await service().create({
    config: { manager: { maxTurns: 4 } },
    createdByAgentId: agentId,
    title: 'Stranded planning',
  });
  await db
    .update(goals)
    .set({ config: { manager: { maxTurns: 4 } } })
    .where(eq(goals.id, graph.goal.id));
  return graph.goal.id;
};

const started = (params: Parameters<AiAgentService['execAgent']>[0], operationId: string) => ({
  agentId: params.agentId!,
  assistantMessageId: 'm',
  autoStarted: true,
  createdAt: new Date().toISOString(),
  message: 'started',
  operationId,
  status: 'running',
  success: true,
  timestamp: new Date().toISOString(),
  topicId: params.appContext!.topicId!,
  userMessageId: 'u',
});

beforeEach(async () => {
  await db.insert(users).values({ id: userId }).onConflictDoNothing();
  await db.insert(agents).values({ id: agentId, userId });
  vi.spyOn(scheduler, 'scheduleGoalAdvance').mockResolvedValue();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const table of [goalEdges, goalEvents, goalNodes, goals, agentOperations, messages, topics])
    await db.delete(table);
  await db.delete(agents);
  await db.delete(users);
});

describe('GoalManagerService with a planning turn whose dispatch never wrote a run', () => {
  // The production failure: `execAgent` failed on a database timeout before
  // writing the planning message or the operation.
  it('lets the owner close the goal once the failed dispatch is past the turn timeout', async () => {
    const goalId = await managedGoal();
    vi.spyOn(AiAgentService.prototype, 'execAgent').mockRejectedValue(
      new Error('timeout exceeded when trying to connect'),
    );
    await service().tick(goalId);
    const receipt = (await model().findById(goalId))!.config!.managerState!;
    expect(receipt.dispatchReturnedWithoutRun).toBe(true);

    await editReceipt(goalId, { startedAt: hoursAgo(2) });
    expect((await service().close(goalId, 'achieved')).status).toBe('achieved');
  });

  // The planning topic was busy, so the dispatch was refused its reservation
  // before the planning message or any operation was written — the call has
  // returned, so the turn is over just like a dispatch that failed outright.
  it('releases a refused topic dispatch immediately so the owner can close the goal', async () => {
    const goalId = await managedGoal();
    vi.spyOn(AiAgentService.prototype, 'execAgent').mockRejectedValue(
      new TopicStartReservationError('Topic tpc remained busy while starting operation x'),
    );
    await service().tick(goalId);
    const receipt = (await model().findById(goalId))!.config!.managerState!;
    expect(receipt.dispatchNeverStarted).toBe(true);
    expect(receipt.consumed).toBe(true);
    expect(receipt.turns).toBe(0);

    expect((await service().close(goalId, 'achieved')).status).toBe('achieved');
    expect((await model().findById(goalId))!.config!.managerState!.consumed).toBe(true);
  });

  it('defers busy-topic retries without spending turns and gives the next run planning ownership', async () => {
    const goalId = await managedGoal();
    const dispatch = vi.spyOn(AiAgentService.prototype, 'execAgent');
    dispatch.mockRejectedValue(
      new TopicStartReservationError('Topic tpc remained busy while starting operation x'),
    );
    await service().tick(goalId);
    const refused = (await model().findById(goalId))!.config!.managerState!;
    expect(refused).toMatchObject({ consumed: true, dispatchNeverStarted: true, turns: 0 });
    expect(Date.parse(refused.retryAfter!)).toBeGreaterThan(Date.now());

    expect((await service().tick(goalId)).outcome).toBe('waiting_external');
    expect(dispatch).toHaveBeenCalledTimes(1);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await editReceipt(goalId, { retryAfter: new Date(0).toISOString() });
      await service().tick(goalId);
      expect((await model().findById(goalId))!.config!.managerState).toMatchObject({
        consumed: true,
        turns: 0,
      });
      expect((await model().findById(goalId))!.status).toBe('running');
    }

    dispatch.mockImplementation(async (params) => {
      await new AgentOperationModel(db, userId).recordStart({
        agentId,
        appContext: { sourceMessageId: params.clientIds!.userMessageId },
        operationId: 'op-topic-free',
        topicId: params.appContext!.topicId!,
      });
      return started(params, 'op-topic-free') as never;
    });
    await editReceipt(goalId, { retryAfter: new Date(0).toISOString() });
    expect((await service().tick(goalId)).outcome).toBe('waiting_external');
    const current = (await model().findById(goalId))!.config!.managerState!;
    expect(current.turns).toBe(1);
    expect(current.token).not.toBe(refused.token);
    expect(current.operationId).toBe('op-topic-free');
    expect(current.topicBusy).toBeUndefined();
    const admission = await new GoalManagerService(db, userId).admission(goalId, {
      operationId: 'op-topic-free',
      token: current.token,
    });
    expect(admission.admission.ok).toBe(true);
    expect(dispatch.mock.calls.at(-1)![0].prompt).toContain(
      '<previousTurn outcome="never_started" />',
    );
  });

  it('settles a legacy refused turn without waiting for the execution timeout', async () => {
    const goalId = await managedGoal();
    vi.spyOn(AiAgentService.prototype, 'execAgent').mockRejectedValue(
      new TopicStartReservationError('Topic tpc remained busy while starting operation x'),
    );
    await service().tick(goalId);
    await editReceipt(goalId, { consumed: false, retryAfter: undefined, turns: 1 });

    expect((await service().tick(goalId)).outcome).toBe('advanced');
    expect((await model().findById(goalId))!.config!.managerState).toMatchObject({
      consumed: true,
      turns: 0,
    });
  });

  it('preserves the busy wait and backs off across repeated refused dispatches', async () => {
    const goalId = await managedGoal();
    const dispatch = vi
      .spyOn(AiAgentService.prototype, 'execAgent')
      .mockRejectedValue(new TopicStartReservationError('Topic remains busy'));
    await service().tick(goalId);
    const first = (await model().findById(goalId))!.config!.managerState!;
    const now = Date.parse(first.topicBusy!.since) + 120_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);

    await service().tick(goalId);
    const next = (await model().findById(goalId))!.config!.managerState!;
    expect(next.topicBusy).toEqual(first.topicBusy);
    expect(next.turns).toBe(0);
    expect(Date.parse(next.retryAfter!) - now).toBe(12_000);
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it('pauses repeated reservation failures at the deadline and resumes with a fresh wait', async () => {
    const goalId = await managedGoal();
    const dispatch = vi
      .spyOn(AiAgentService.prototype, 'execAgent')
      .mockRejectedValue(new TopicStartReservationError('Topic remains busy'));
    await service().tick(goalId);
    const first = (await model().findById(goalId))!.config!.managerState!;
    const now = Date.parse(first.topicBusy!.since) + BUSY_TOPIC_TIMEOUT_MS;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);

    expect((await service().tick(goalId)).outcome).toBe('no_progress');
    const paused = (await model().findById(goalId))!;
    expect(paused.status).toBe('paused');
    expect(paused.config!.managerState).toMatchObject({ consumed: true, turns: 0 });
    expect(dispatch).toHaveBeenCalledTimes(2);
    await service().tick(goalId);
    expect(dispatch).toHaveBeenCalledTimes(2);

    await service().resume(goalId);
    expect((await model().findById(goalId))!.config!.managerState!.topicBusy).toBeUndefined();
    await service().tick(goalId);
    const resumed = (await model().findById(goalId))!.config!.managerState!;
    expect(Date.parse(resumed.topicBusy!.since)).toBeGreaterThan(
      Date.parse(first.topicBusy!.since),
    );
    expect((await model().findById(goalId))!.status).toBe('running');
  });

  it.each([
    ['waiting_for_human', 'waiting_human'],
    ['waiting_for_async_tool', 'waiting_external'],
  ] as const)(
    'waits on a topic held by %s without dispatching another agent',
    async (status, outcome) => {
      const goalId = await managedGoal();
      const dispatch = vi
        .spyOn(AiAgentService.prototype, 'execAgent')
        .mockRejectedValue(new TopicStartReservationError('Topic remains busy'));
      await service().tick(goalId);
      const state = (await model().findById(goalId))!.config!.managerState!;
      const operations = new AgentOperationModel(db, userId);
      await operations.recordStart({ agentId, operationId: 'topic-owner', topicId: state.topicId });
      await db.update(agentOperations).set({ status }).where(eq(agentOperations.id, 'topic-owner'));
      await db
        .update(topics)
        .set({
          metadata: {
            runningOperation: { assistantMessageId: 'owner-message', operationId: 'topic-owner' },
          },
        })
        .where(eq(topics.id, state.topicId));
      const clock = vi
        .spyOn(Date, 'now')
        .mockReturnValue(Date.parse(state.topicBusy!.since) + 120_000);

      expect(await service().tick(goalId)).toMatchObject({
        outcome,
        message: expect.stringContaining(status),
      });
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(scheduler.scheduleGoalAdvance).toHaveBeenLastCalledWith(
        expect.objectContaining({ delay: 12 }),
      );

      clock.mockReturnValue(Date.parse(state.topicBusy!.since) + BUSY_TOPIC_TIMEOUT_MS);
      expect((await service().tick(goalId)).outcome).toBe('no_progress');
      expect((await model().findById(goalId))!.status).toBe('paused');
      expect((await operations.findById('topic-owner'))!.status).toBe(status);
      expect(dispatch).toHaveBeenCalledTimes(1);
    },
  );

  it('does not restart a refused dispatch after the goal is closed', async () => {
    const goalId = await managedGoal();
    const dispatch = vi
      .spyOn(AiAgentService.prototype, 'execAgent')
      .mockRejectedValue(new TopicStartReservationError('Topic remains busy'));
    await service().tick(goalId);
    await service().close(goalId, 'canceled');
    await editReceipt(goalId, { retryAfter: new Date(0).toISOString() });
    await service().tick(goalId);
    expect((await model().findById(goalId))!.status).toBe('canceled');
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('dispatches a fresh planning turn once the topic owner finishes', async () => {
    const goalId = await managedGoal();
    const dispatch = vi
      .spyOn(AiAgentService.prototype, 'execAgent')
      .mockRejectedValue(new TopicStartReservationError('Topic remains busy'));
    await service().tick(goalId);
    const state = (await model().findById(goalId))!.config!.managerState!;
    const operations = new AgentOperationModel(db, userId);
    await operations.recordStart({
      agentId,
      operationId: 'previous-owner',
      topicId: state.topicId,
    });
    await db
      .update(topics)
      .set({
        metadata: {
          runningOperation: { assistantMessageId: 'owner-message', operationId: 'previous-owner' },
        },
      })
      .where(eq(topics.id, state.topicId));
    await editReceipt(goalId, { retryAfter: new Date(0).toISOString() });
    await service().tick(goalId);
    expect(dispatch).toHaveBeenCalledTimes(1);

    await db
      .update(agentOperations)
      .set({ status: 'done' })
      .where(eq(agentOperations.id, 'previous-owner'));
    dispatch.mockImplementation(async (params) => {
      await operations.recordStart({
        agentId,
        appContext: { sourceMessageId: params.clientIds!.userMessageId },
        operationId: 'fresh-planner',
        topicId: params.appContext!.topicId!,
      });
      return started(params, 'fresh-planner') as never;
    });
    await service().tick(goalId);
    const next = (await model().findById(goalId))!.config!.managerState!;
    expect(next).toMatchObject({ operationId: 'fresh-planner', turns: 1 });
    expect(next.topicBusy).toBeUndefined();
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it('refuses to settle a turn whose dispatch may still be pending', async () => {
    const goalId = await managedGoal();
    vi.spyOn(AiAgentService.prototype, 'execAgent').mockImplementation(async (params) => {
      await editReceipt(goalId, { startedAt: hoursAgo(2) });
      await expect(service().close(goalId, 'achieved')).rejects.toThrow(/not closed/);
      return started(params, 'op-stranded-pending') as never;
    });

    await service().tick(goalId);
    expect((await model().findById(goalId))!.config!.managerState!.consumed).toBeFalsy();
  });
});

/**
 * A dispatch that returns after the owner settled its turn has a run nothing
 * else will stop, so the dispatch stops it itself.
 */
describe('GoalManagerService with a dispatch that returns after the owner settled the turn', () => {
  it('interrupts the late run of a closed goal', async () => {
    const goalId = await managedGoal();
    const interrupt = vi
      .spyOn(AiAgentService.prototype, 'interruptTask')
      .mockResolvedValue({ success: true } as never);
    vi.spyOn(AiAgentService.prototype, 'execAgent').mockImplementation(async (params) => {
      await editReceipt(goalId, { startedAt: hoursAgo(25) });
      expect((await service().close(goalId, 'achieved')).status).toBe('achieved');
      return started(params, 'op-stranded-late') as never;
    });

    await service().tick(goalId);

    expect(interrupt).toHaveBeenCalledWith(
      expect.objectContaining({ operationId: 'op-stranded-late' }),
    );
    expect((await model().findById(goalId))!.status).toBe('achieved');
  });

  it('interrupts the late run once a newer turn replaced its receipt', async () => {
    const goalId = await managedGoal();
    const interrupt = vi
      .spyOn(AiAgentService.prototype, 'interruptTask')
      .mockResolvedValue({ success: true } as never);
    vi.spyOn(AiAgentService.prototype, 'execAgent').mockImplementation(async (params) => {
      await editReceipt(goalId, { startedAt: hoursAgo(25) });
      await service().close(goalId, 'achieved');
      // Reopened, and the next tick claimed a fresh turn.
      await editReceipt(goalId, { consumed: false, token: 'newer-turn' });
      return started(params, 'op-stranded-superseded') as never;
    });

    await service().tick(goalId);

    expect(interrupt).toHaveBeenCalledWith(
      expect.objectContaining({ operationId: 'op-stranded-superseded' }),
    );
  });

  it('keeps an unconfirmed late run stoppable by pausing the closed goal', async () => {
    const goalId = await managedGoal();
    vi.spyOn(AiAgentService.prototype, 'interruptTask').mockResolvedValue({
      deviceCancellationConfirmed: false,
      success: true,
    } as never);
    vi.spyOn(AiAgentService.prototype, 'execAgent').mockImplementation(async (params) => {
      await editReceipt(goalId, { startedAt: hoursAgo(25) });
      await service().close(goalId, 'achieved');
      return started(params, 'op-stranded-unconfirmed') as never;
    });

    await service().tick(goalId);

    const goal = (await model().findById(goalId))!;
    expect(goal.status).toBe('paused');
    expect(goal.config!.managerState).toMatchObject({
      consumed: false,
      operationId: 'op-stranded-unconfirmed',
    });
  });
});
