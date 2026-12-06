/**
 * Root error boundary, exported as `ErrorBoundary` from `src/app/_layout.tsx`.
 * It replaces the root layout, so it brings its own theme providers. Reports the
 * error to Sentry and shows the Sentry event id as REPORT_ID only when Sentry
 * returned one (no reporting in development or local builds, so no id).
 * It also hides the native splash: the root layout's animated splash, which
 * normally hides it, is unmounted when an error replaces the layout.
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SplashScreen, type ErrorBoundaryProps } from 'expo-router';
import Animated, { withSpring } from 'react-native-reanimated';
import { ThemeProvider, useTheme } from '@shopify/restyle';
import { PaperProvider } from 'react-native-paper';
import { Box, Text } from '@/shared/ui/base';
import { PrimaryButton } from '@/shared/ui/button/primary-button';
import { getSharedStyles } from '@/shared/theme/shared-styles';
import { paperTheme, theme as appTheme, type Theme } from '@/shared/theme';
import { captureError } from '@/shared/lib/sentry';

// Mount entrance: scale 0.9 -> 1 with a fade, driven by a spring.
const contentEntering = () => {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ scale: 0.9 }] },
    animations: {
      opacity: withSpring(1),
      transform: [{ scale: withSpring(1) }],
    },
  };
};

export function GlobalErrorBoundary(props: ErrorBoundaryProps) {
  return (
    <ThemeProvider theme={appTheme}>
      <PaperProvider theme={paperTheme}>
        <GlobalErrorContent {...props} />
      </PaperProvider>
    </ThemeProvider>
  );
}

function GlobalErrorContent({ error, retry }: ErrorBoundaryProps) {
  const { t } = useTranslation('common');
  const theme = useTheme<Theme>();
  const styles = getSharedStyles(theme);
  const [reportId, setReportId] = useState<string | null>(null);

  useEffect(() => {
    setReportId(captureError(error));
  }, [error]);

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  return (
    <Box
      flex={1}
      backgroundColor="background"
      justifyContent="center"
      alignItems="center"
      padding="xl"
    >
      <Animated.View
        entering={contentEntering}
        style={{ alignItems: 'center', width: '100%' }}
      >
        <Box
          width={70}
          height={70}
          borderRadius="m"
          borderWidth={1}
          borderColor="error"
          justifyContent="center"
          alignItems="center"
          marginBottom="l"
        >
          <Text color="error" variant="header-xl">
            !
          </Text>
        </Box>

        <Text
          style={[
            styles.monoText,
            { color: theme.colors.error, marginBottom: 8 },
          ]}
        >
          [ {t('globalError.systemAnomaly')} ]
        </Text>

        <Text variant="header-xl" textAlign="center" color="textPrimary">
          {t('globalError.title')}
        </Text>

        <Text
          variant="body-md"
          textAlign="center"
          color="textSecondary"
          marginTop="m"
          style={{ lineHeight: 24 }}
        >
          {t('globalError.message')}
        </Text>

        <PrimaryButton
          onPress={retry}
          style={{
            marginTop: 32,
            width: '100%',
            backgroundColor: theme.colors.error,
          }}
          labelStyle={{ color: 'white' }}
          icon="refresh"
        >
          {t('globalError.retryButton')}
        </PrimaryButton>

        {reportId && (
          <Box marginTop="xl" opacity={0.3}>
            <Text style={[styles.monoText, { fontSize: 7 }]}>
              {t('globalError.reportId', { id: reportId })}
            </Text>
          </Box>
        )}
      </Animated.View>
    </Box>
  );
}
