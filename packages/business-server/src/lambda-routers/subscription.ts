import { publicProcedure, router } from '@/libs/trpc/lambda';

export const subscriptionRouter = router({
  getSubscription: publicProcedure.query(async () => null),
});
