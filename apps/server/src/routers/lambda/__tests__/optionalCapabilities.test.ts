// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { subscriptionRouter } from '@/business/server/lambda-routers/subscription';
import { createCallerFactory, router } from '@/libs/trpc/lambda';
import { createContextInner } from '@/libs/trpc/lambda/context';

import { configRouter } from '../config';

const createCaller = createCallerFactory(
  router({ config: configRouter, subscription: subscriptionRouter }),
);

describe('self-hosted optional capabilities', () => {
  it.each([undefined, 'user-1'])('returns no subscription for user %s', async (userId) => {
    const caller = createCaller({ ...(await createContextInner()), userId });
    await expect(caller.subscription.getSubscription()).resolves.toBeNull();
  });

  it.each([undefined, 'user-1'])('returns no support agent for user %s', async (userId) => {
    const caller = createCaller({ ...(await createContextInner()), userId });
    await expect(caller.config.getSupportAgentStatus()).resolves.toBeNull();
  });
});
