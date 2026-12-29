// training-color-utils.ts
import type { TrainingType } from '@prisma/client';
import type { VariantProps } from 'class-variance-authority';
import { badgeVariants } from '@/components/ui/badge';

// Export all types for iteration
export const ALL_TRAINING_TYPES: TrainingType[] = [
  'Binance',
  'Dashboard',
  'Redis',
  'Instruction',
  'Image',
  'None',
];

// Determine badge colors
type BadgeColor = Exclude<VariantProps<typeof badgeVariants>['color'], null | undefined>;

const detailColorMap: Record<TrainingType, BadgeColor> = {
  Binance: 'yellow',
  Dashboard: 'blue',
  Redis: 'teal',
  Instruction: 'green',
  Image: 'pink',
  None: 'purple',
};

const fallbackColor: BadgeColor = 'gray';

export const getColorForType = (t: TrainingType): BadgeColor =>
  detailColorMap[t] ?? fallbackColor;
