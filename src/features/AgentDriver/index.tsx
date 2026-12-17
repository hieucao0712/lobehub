'use client';

import { DEFAULT_PROVIDER } from '@lobechat/business-const';
import { DEFAULT_MODEL } from '@lobechat/const';
import { CUSTOM_EXTERNAL_AGENT_TYPE, isExternalAgentType } from '@lobechat/heterogeneous-agents';
import { resolveExternalAgentId } from '@lobechat/types';
import { confirmModal, Flexbox, Text, toast } from '@lobehub/ui';
import { memo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { AGENT_SHARE_ALLOWED_PROVIDERS } from '@/business/agent-share';
import { useAgentShareSupported } from '@/business/client/useAgentShareSupported';
import { ProductLogo } from '@/components/Branding';
import { ICON_SIZE } from '@/const/iconSize';
import { CONNECTABLE_PROVIDERS, getConnectableProvider } from '@/features/ConnectAgent/providers';
import { ExternalAgentIcon } from '@/features/HeterogeneousAgent/clientConfig';
import { useSelectableChatModels } from '@/hooks/useSelectableChatModels';
import { useAgentStore } from '@/store/agent';
import { agentByIdSelectors, agentSelectors } from '@/store/agent/selectors';
import { useUserStore } from '@/store/user';
import { settingsSelectors } from '@/store/user/selectors';

import { DriverGrid, DriverOptions, DriverTile } from './DriverOptions';
import { type ExternalAgentPick, openExternalAgentPicker } from './ExternalAgentPicker';
import {
  type DriverTarget,
  planDriverSwitch,
  planDriverSwitchPromptNote,
  resolveHarnessModel,
  runDriverSwitch,
} from './switchPlan';

const HARNESS = 'lobehub';

interface AgentDriverSelectProps {
  agentId: string;
  /** False when the viewer may not edit this agent. */
  canEdit: boolean;
}

/**
 * Which engine runs this agent: LobeHub Harness, where the model, tools and instruction are
 * all chosen on this agent, a heterogeneous agent CLI (Claude Code, Codex, …) that brings its
 * own runtime, or an external agent — one with its own runtime, identity and memory (OpenClaw,
 * Hermes, or any agent registered on a device). It is one field whose value is the current
 * driver — choosing another asks first, because what can be configured below changes with it.
 *
 * An external agent lives on one device, so choosing one first opens a picker for the device
 * and the agent found on it.
 */
const AgentDriverSelect = memo<AgentDriverSelectProps>(({ agentId, canEdit }) => {
  const { t } = useTranslation('setting');
  const agencyConfig = useAgentStore(
    (s) => agentSelectors.getAgentConfigById(agentId)(s)?.agencyConfig,
  );
  const heterogeneousProvider = agencyConfig?.heterogeneousProvider;
  const isWorkspaceAgent = useAgentStore(agentByIdSelectors.isWorkspaceAgentById(agentId));
  const isPrivateAgent = useAgentStore((s) => s.agentMap[agentId]?.visibility === 'private');
  const updateAgentConfigById = useAgentStore((s) => s.updateAgentConfigById);
  const defaults = useUserStore(settingsSelectors.defaultAgentConfig);
  const { isShared } = useAgentShareSupported(agentId);
  const enabledChatModels = useSelectableChatModels();

  const harnessName = t('settingAgent.driver.harness');
  const current = heterogeneousProvider?.type ?? HARNESS;

  const switchTo = (target: DriverTarget, name: string) => {
    const promptNote = planDriverSwitchPromptNote({
      currentType: heterogeneousProvider?.type,
      target,
    });

    confirmModal({
      cancelText: t('cancel', { ns: 'common' }),
      okText: t('settingAgent.driver.switchOk'),
      title: t('settingAgent.driver.switchTitle', { name }),
      content: (
        <Flexbox gap={8}>
          <Text>{t('settingAgent.driver.switchKeepTopics', { name })}</Text>
          {promptNote === 'loses' && (
            <Text type={'warning'}>{t('settingAgent.driver.switchLosesPrompt', { name })}</Text>
          )}
          {promptNote === 'adds' && (
            <Text>{t('settingAgent.driver.switchAddsPrompt', { name })}</Text>
          )}
          {promptNote === 'backHarness' && (
            <Text>{t('settingAgent.driver.switchBackHarness')}</Text>
          )}
          {promptNote === 'backHarnessTools' && (
            <Text>{t('settingAgent.driver.switchBackHarnessTools')}</Text>
          )}
        </Flexbox>
      ),
      onOk: async () => {
        const plan = planDriverSwitch({
          currentlyHeterogeneous: !!heterogeneousProvider,
          defaults: resolveHarnessModel({
            allowedProviders: isShared ? AGENT_SHARE_ALLOWED_PROVIDERS : undefined,
            defaults: {
              model: defaults.model ?? DEFAULT_MODEL,
              provider: defaults.provider ?? DEFAULT_PROVIDER,
            },
            enabledChatModels,
            fallback: { model: DEFAULT_MODEL, provider: DEFAULT_PROVIDER },
          }),
          target,
        });

        // What the agent is now, kept so a half-finished switch can be undone.
        const before = agentSelectors.getAgentConfigById(agentId)(useAgentStore.getState());
        const previous = {
          heterogeneousProvider: before?.agencyConfig?.heterogeneousProvider,
          model: before?.model,
          provider: before?.provider,
        };

        const result = await runDriverSwitch({
          agentId,
          plan,
          previous,
          write: updateAgentConfigById,
        });
        if (result === 'switched') toast.success(t('settingAgent.driver.switched', { name }));
        else if (result === 'failed') toast.error(t('settingAgent.driver.switchFailed'));
      },
    });
  };

  const pickExternal = (preferredType: string) =>
    openExternalAgentPicker({
      current: {
        deviceId: agencyConfig?.boundDeviceId,
        externalAgentId: resolveExternalAgentId(heterogeneousProvider ?? undefined),
        type: heterogeneousProvider?.type,
      },
      isPrivateAgent,
      isWorkspaceAgent,
      onConfirm: ({ deviceId, externalAgentId, title, type }: ExternalAgentPick) =>
        switchTo({ deviceId, externalAgentId, kind: 'external', type }, title),
      preferredType,
    });

  const choose = (value: string) => {
    if (value === HARNESS) {
      if (value !== current) switchTo({ kind: 'harness' }, harnessName);
      return;
    }

    // An external agent is picked together with its device — also to move the current one to
    // another device or another agent there.
    if (isExternalAgentType(value)) return pickExternal(value);

    if (value === current) return;
    const provider = getConnectableProvider(value as never);
    if (!provider) return;
    switchTo({ command: provider.command, kind: 'hetero', type: provider.type }, provider.title);
  };

  const providerTile = (provider: (typeof CONNECTABLE_PROVIDERS)[number]) => (
    <DriverTile
      disabled={!canEdit}
      icon={<provider.brand.Avatar size={20} />}
      key={provider.type}
      label={provider.title}
      selected={provider.type === current}
      onChoose={() => choose(provider.type)}
    />
  );

  const group = (title: string, children: ReactNode) => (
    <Flexbox gap={8}>
      <Text fontSize={12} type={'secondary'}>
        {title}
      </Text>
      {children}
    </Flexbox>
  );

  // Every option is in view, so the choice is a look rather than a lookup.
  return (
    <Flexbox gap={16}>
      {group(
        t('settingAgent.driver.groupHarness'),
        <DriverGrid>
          <DriverTile
            disabled={!canEdit}
            icon={<ProductLogo size={ICON_SIZE.xl} style={{ flex: 'none' }} />}
            label={harnessName}
            selected={current === HARNESS}
            onChoose={() => choose(HARNESS)}
          />
        </DriverGrid>,
      )}
      {group(
        t('settingAgent.driver.groupCli'),
        <DriverOptions
          disabled={!canEdit}
          options={CONNECTABLE_PROVIDERS.filter((p) => p.kind !== 'external')}
          value={current}
          onChange={choose}
        />,
      )}
      {group(
        t('settingAgent.driver.groupExternal'),
        <DriverGrid>
          <>
            {CONNECTABLE_PROVIDERS.filter((p) => p.kind === 'external').map((p) => providerTile(p))}
            <DriverTile
              disabled={!canEdit}
              icon={<ExternalAgentIcon.Avatar size={ICON_SIZE.xl} />}
              label={t('settingAgent.driver.externalCustom')}
              selected={current === CUSTOM_EXTERNAL_AGENT_TYPE}
              onChoose={() => choose(CUSTOM_EXTERNAL_AGENT_TYPE)}
            />
          </>
        </DriverGrid>,
      )}
    </Flexbox>
  );
});

AgentDriverSelect.displayName = 'AgentDriverSelect';

export default AgentDriverSelect;
