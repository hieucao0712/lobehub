import { isLocalHeterogeneousType } from '@lobechat/heterogeneous-agents';
import isEqual from 'fast-deep-equal';

import { useHomeStore } from '@/store/home';
import { homeAgentListSelectors } from '@/store/home/selectors';
import { useUserStore } from '@/store/user';
import { authSelectors } from '@/store/user/selectors';

export const useServiceModelAgents = () => {
  const isLogin = useUserStore(authSelectors.isLogin);
  useHomeStore((state) => state.useFetchAgentList)(isLogin);
  return useHomeStore(
    (state) =>
      homeAgentListSelectors
        .allAgents(state)
        .filter(
          (agent) => !!agent.heterogeneousType && isLocalHeterogeneousType(agent.heterogeneousType),
        ),
    isEqual,
  );
};
