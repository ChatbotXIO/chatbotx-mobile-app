import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { withAlpha } from '@/theme/color-utils';
import { useTheme } from '@/theme/use-theme';

interface WindowClosedBarProps {
  channel: string | null;
  /** Shown when the server still accepts a template-first flow on this channel. */
  onSendFlow?: () => void;
  /** Shown when the server accepts an approved WhatsApp template outside the window. */
  onSendTemplate?: () => void;
}

function bannerKey(channel: string | null, canSend: boolean): string {
  switch (channel) {
    case 'messenger':
    case 'instagram':
      return canSend ? 'chat.windowClosedBannerMetaFlow' : 'chat.windowClosedBannerMeta';
    case 'tiktok':
      return 'chat.windowClosedBannerTiktok';
    default:
      return 'chat.windowClosedBanner';
  }
}

/** Replaces the text input once the channel's customer-service window has closed: explains why and
 * offers what the server still allows (`closedSendOptions`): a WhatsApp template, a template-first
 * flow, or nothing (the contact must write first). */
export function WindowClosedBar({ channel, onSendFlow, onSendTemplate }: WindowClosedBarProps) {
  const { t } = useTranslation();
  const { colors, spacing, radius } = useTheme();

  return (
    <View>
      <View
        style={[
          styles.banner,
          {
            backgroundColor: withAlpha(colors.warning, 0.14),
            paddingHorizontal: spacing.md,
            paddingVertical: spacing.base,
            gap: spacing.base,
          },
        ]}
      >
        <Icon name="clock" size={18} color={colors.warning} />
        <Text variant="caption" style={styles.bannerText}>
          {t(bannerKey(channel, Boolean(onSendFlow || onSendTemplate)))}
        </Text>
      </View>
      <View style={{ padding: spacing.sm, gap: spacing.xs }}>
        {onSendTemplate ? (
          <Pressable
            accessibilityRole="button"
            onPress={onSendTemplate}
            style={[styles.action, { backgroundColor: colors.brand, borderRadius: radius.full }]}
          >
            <Text variant="bodyStrong" color="onBrand">
              {t('chat.sendWhatsappTemplate')}
            </Text>
          </Pressable>
        ) : null}
        {onSendFlow ? (
          <Pressable
            accessibilityRole="button"
            onPress={onSendFlow}
            style={[styles.action, { backgroundColor: colors.brand, borderRadius: radius.full }]}
          >
            <Text variant="bodyStrong" color="onBrand">
              {t('chat.sendFlow')}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: 'row', alignItems: 'flex-start' },
  bannerText: { flex: 1 },
  action: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});
