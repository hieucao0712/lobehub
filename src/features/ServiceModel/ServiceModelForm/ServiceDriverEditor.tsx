import {
  heteroAgentSupportsImageInput,
  isLocalHeterogeneousType,
} from '@lobechat/heterogeneous-agents';
import {
  localCliConfigProvider,
  parseLocalCliProvider,
} from '@lobechat/heterogeneous-agents/serviceModel';
import type { HeterogeneousProviderConfig, ServiceModelDriverConfig } from '@lobechat/types';
import { Button, createModal, Flexbox, Input, Text, TextArea, useModalContext } from '@lobehub/ui';
import { t } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import KeyValueEditor from '@/components/KeyValueEditor';
import { DriverOptions } from '@/features/AgentDriver/DriverOptions';
import { CONNECTABLE_PROVIDERS } from '@/features/ConnectAgent/providers';
import { useUserStore } from '@/store/user';

import type { ModelRef } from '../serviceModelState';
import { ServiceDriverModelSelect } from './ServiceDriverModelSelect';
import type { ModelKind } from './useModelCatalog';

const ServiceDriverEditor = ({
  initial,
  kind,
  onConfirm,
}: {
  initial: ModelRef;
  kind: ModelKind;
  onConfirm: (value: ModelRef) => void;
}) => {
  const { t } = useTranslation('setting');
  const { close } = useModalContext();
  const target = parseLocalCliProvider(initial.provider);
  const stored = useUserStore((s) =>
    target?.kind === 'config' ? s.settings.systemAgent?.drivers?.[target.id] : undefined,
  );
  const [config, setConfig] = useState<ServiceModelDriverConfig>(() =>
    structuredClone(
      (stored as ServiceModelDriverConfig) || {
        agencyConfig: {
          heterogeneousProvider: { type: target?.kind === 'cli' ? target.agentType : 'codex' },
        },
      },
    ),
  );
  const driver = config.agencyConfig.heterogeneousProvider!;
  const [cwd, setCwd] = useState(config.workingDirectory || '');
  const patch = (next: Partial<HeterogeneousProviderConfig>) =>
    setConfig((previous) => ({
      ...previous,
      agencyConfig: {
        ...previous.agencyConfig,
        heterogeneousProvider: { ...previous.agencyConfig.heterogeneousProvider!, ...next },
      },
    }));
  const field = (label: string, input: React.ReactNode) => (
    <Flexbox gap={6}>
      <Text>{label}</Text>
      {input}
    </Flexbox>
  );
  return (
    <Flexbox gap={16}>
      <DriverOptions
        value={driver.type}
        options={CONNECTABLE_PROVIDERS.filter(
          (provider) =>
            provider.kind === 'cli' &&
            (kind !== 'vision' || heteroAgentSupportsImageInput(provider.type)),
        )}
        onChange={(type) => {
          if (isLocalHeterogeneousType(type))
            setConfig({ agencyConfig: { heterogeneousProvider: { type } } });
        }}
      />
      {field(
        t('serviceModel.driver.command'),
        <Input
          value={driver.command || ''}
          onChange={(event) => patch({ command: event.target.value })}
        />,
      )}
      {field(
        t('serviceModel.driver.model'),
        <ServiceDriverModelSelect
          config={{ ...config, workingDirectory: cwd.trim() || undefined }}
          key={driver.type}
          onChange={patch}
        />,
      )}
      {field(
        t('serviceModel.driver.arguments'),
        <TextArea
          value={driver.args?.join('\n') || ''}
          onChange={(event) => patch({ args: event.target.value.split('\n').filter(Boolean) })}
        />,
      )}
      {field(
        t('serviceModel.driver.environment'),
        <KeyValueEditor value={driver.env} onChange={(env) => patch({ env })} />,
      )}
      {field(
        t('serviceModel.driver.directory'),
        <Input value={cwd} onChange={(event) => setCwd(event.target.value)} />,
      )}
      {field(
        t('serviceModel.driver.context'),
        <TextArea
          value={driver.systemContext || ''}
          onChange={(event) => patch({ systemContext: event.target.value })}
        />,
      )}
      <Button
        type="primary"
        onClick={() => {
          const id = target?.kind === 'config' ? target.id : crypto.randomUUID();
          onConfirm({
            model: `local-cli-${driver.type}`,
            provider: localCliConfigProvider(id),
            driverConfig: { ...config, workingDirectory: cwd.trim() || undefined },
          });
          close();
        }}
      >
        {t('save', { ns: 'common' })}
      </Button>
    </Flexbox>
  );
};

export const openServiceDriverEditor = (
  initial: ModelRef,
  kind: ModelKind,
  onConfirm: (value: ModelRef) => void,
) =>
  createModal({
    content: <ServiceDriverEditor initial={initial} kind={kind} onConfirm={onConfirm} />,
    footer: null,
    title: t('serviceModel.driver.configure', { ns: 'setting' }),
    width: 'min(800px, 90vw)',
  });
