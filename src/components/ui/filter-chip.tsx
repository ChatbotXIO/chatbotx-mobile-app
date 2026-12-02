import { Pressable, StyleSheet } from 'react-native';

import { Text } from '@/components/ui/text';
import { useTheme } from '@/theme/use-theme';

interface FilterChipProps {
  label: string;
  active: boolean;
  onPress: () => void;
}

/** Toggleable pill used by the filter sheets (channel, status, tags). */
export function FilterChip({ label, active, onPress }: FilterChipProps) {
  const { colors, radius, spacing } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[
        styles.chip,
        {
          backgroundColor: active ? colors.brand : colors.surface2,
          borderRadius: radius.full,
          paddingHorizontal: spacing.ms,
        },
      ]}
    >
      <Text variant="caption" color={active ? 'inverse' : 'primary'}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    paddingVertical: 6,
  },
});
