import type { GoalManagerState } from '@lobechat/types';

import { goalPollDelay } from '../scheduler/pollDelay';

export const BUSY_TOPIC_TIMEOUT_MS = 20 * 60_000;

/** A refused dispatch belongs to one continuous wait, not a new execution. */
export const busyTopicRetry = (
  state: Pick<GoalManagerState, 'startedAt' | 'topicBusy' | 'topicId'>,
  now = Date.now(),
) => {
  const recorded =
    state.topicBusy?.topicId === state.topicId ? state.topicBusy.since : state.startedAt;
  const since = Number.isFinite(Date.parse(recorded)) ? recorded : new Date(now).toISOString();
  return {
    since,
    paused: now - Date.parse(since) >= BUSY_TOPIC_TIMEOUT_MS,
    retryAfter: new Date(now + goalPollDelay(since, now) * 1000).toISOString(),
  };
};
