import { cssVar, Flexbox, Text } from '@lobehub/ui';
import { memo, type ReactNode } from 'react';

import type { ConnectableProvider } from '@/features/ConnectAgent/providers';

interface DriverTileProps {
  disabled: boolean;
  icon: ReactNode;
  label: string;
  onChoose: () => void;
  selected: boolean;
}

/** One driver as a tile; the chosen one is outlined, and one that cannot be picked is dimmed. */
export const DriverTile = memo<DriverTileProps>(({ disabled, icon, label, onChoose, selected }) => (
  <Flexbox
    horizontal
    align={'center'}
    aria-checked={selected}
    gap={10}
    role={'radio'}
    tabIndex={disabled ? -1 : 0}
    style={{
      background: selected ? cssVar.colorFillTertiary : 'transparent',
      border: `1px solid ${selected ? cssVar.colorText : cssVar.colorBorderSecondary}`,
      borderRadius: 10,
      cursor: disabled ? 'not-allowed' : 'pointer',
      opacity: disabled ? 0.5 : 1,
      padding: '10px 12px',
    }}
    onClick={() => {
      if (!disabled) onChoose();
    }}
    onKeyDown={(event) => {
      if (event.key === 'Enter' && !disabled) onChoose();
    }}
  >
    {icon}
    <Text ellipsis style={{ fontWeight: selected ? 600 : 400 }}>
      {label}
    </Text>
  </Flexbox>
));

DriverTile.displayName = 'DriverTile';

export const DriverGrid = ({ children }: { children: ReactNode }) => (
  <div
    role="radiogroup"
    style={{
      display: 'grid',
      gap: 8,
      gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))',
    }}
  >
    {children}
  </div>
);

export const DriverOptions = ({
  options,
  disabled = false,
  value,
  onChange,
}: {
  options: ConnectableProvider[];
  disabled?: boolean;
  value?: string;
  onChange: (type: string) => void;
}) => (
  <DriverGrid>
    {options.map((provider) => (
      <DriverTile
        disabled={disabled}
        icon={<provider.brand.Avatar size={20} />}
        key={provider.type}
        label={provider.title}
        selected={provider.type === value}
        onChoose={() => onChange(provider.type)}
      />
    ))}
  </DriverGrid>
);
