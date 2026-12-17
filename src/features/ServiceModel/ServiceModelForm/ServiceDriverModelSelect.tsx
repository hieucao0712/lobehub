import type {
  HeterogeneousProviderConfig,
  ListHeterogeneousAgentModelsParams,
  ServiceModelDriverConfig,
} from '@lobechat/types';
import { getHeteroSelectorCapability } from '@lobechat/types';
import { useState } from 'react';

import { ModelCatalogMenu } from '@/features/ChatInput/ControlBar/HeteroModel/ModelCatalogSelector';
import { getStaticModelOptions } from '@/features/ChatInput/ControlBar/HeteroModel/modelOptions';
import { useModelCatalog } from '@/features/ChatInput/ControlBar/HeteroModel/useModelCatalog';
import { deviceSelectors, useDeviceStore } from '@/store/device';

import { resolveServiceDriverCatalogTarget, selectServiceDriverModel } from './serviceDriverModels';

export const ServiceDriverModelSelect = ({
  config,
  onChange,
}: {
  config: ServiceModelDriverConfig;
  onChange: (patch: Partial<HeterogeneousProviderConfig>) => void;
}) => {
  const provider = config.agencyConfig.heterogeneousProvider!;
  const capability = getHeteroSelectorCapability(provider.type)?.model;
  const dynamic = capability?.source === 'catalog';
  const [open, setOpen] = useState(false);
  useDeviceStore((s) => s.useFetchDevices)(dynamic);
  const devices = useDeviceStore(deviceSelectors.deviceList);
  const loaded = useDeviceStore(deviceSelectors.isDeviceListLoaded);
  const target = resolveServiceDriverCatalogTarget(config, devices);
  const catalog = useModelCatalog({
    ...target,
    isDeviceListLoading: !loaded,
    isPreferenceLoading: false,
    open,
    provider,
    targetReady: dynamic && target.targetReady,
    type: provider.type as ListHeterogeneousAgentModelsParams['type'],
  });
  const data = dynamic
    ? catalog.data
    : {
        models: getStaticModelOptions(provider.type).map((item) => ({
          id: item.value,
          modelId: item.value,
          label: item.label,
          providerId: provider.type,
        })),
        status: 'success' as const,
        updatedAt: 0,
      };
  return (
    <ModelCatalogMenu
      showDefaultModel
      disabled={false}
      model={capability?.resolve(provider) || ''}
      type={provider.type}
      catalog={{
        ...catalog,
        data,
        targetReady: !dynamic || target.targetReady,
      }}
      onOpenChange={setOpen}
      onSelect={(model) => onChange(selectServiceDriverModel(provider, model))}
    />
  );
};
