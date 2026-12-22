import { describe, expect, it } from 'vitest';

import { BUSY_TOPIC_TIMEOUT_MS, busyTopicRetry } from './busyTopic';

const startedAt = '2026-12-22T06:00:00.000Z';
const start = Date.parse(startedAt);
const topicId = 'planning-topic';

describe('busyTopicRetry', () => {
  it('preserves the first wait across refusals and increases the retry delay', () => {
    const first = busyTopicRetry({ startedAt, topicId }, start);
    expect(first).toEqual({
      since: startedAt,
      paused: false,
      retryAfter: new Date(start + 5000).toISOString(),
    });
    const next = busyTopicRetry(
      {
        startedAt: new Date(start + 120_000).toISOString(),
        topicId,
        topicBusy: { since: first.since, topicId },
      },
      start + 120_000,
    );
    expect(next.since).toBe(startedAt);
    expect(Date.parse(next.retryAfter) - (start + 120_000)).toBe(12_000);
    expect(next.paused).toBe(false);
  });

  it('bounds the wait without charging a planning turn', () => {
    expect(busyTopicRetry({ startedAt, topicId }, start + BUSY_TOPIC_TIMEOUT_MS - 1).paused).toBe(
      false,
    );
    const last = busyTopicRetry({ startedAt, topicId }, start + BUSY_TOPIC_TIMEOUT_MS);
    expect(last.paused).toBe(true);
    expect(Date.parse(last.retryAfter) - (start + BUSY_TOPIC_TIMEOUT_MS)).toBe(60_000);
  });

  it('starts a new wait when the planning topic changes', () => {
    const now = start + BUSY_TOPIC_TIMEOUT_MS;
    const current = new Date(now).toISOString();
    expect(
      busyTopicRetry(
        { startedAt: current, topicId, topicBusy: { since: startedAt, topicId: 'old-topic' } },
        now,
      ),
    ).toMatchObject({ since: current, paused: false });
  });
});
