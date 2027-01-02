import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { View, Pressable } from 'react-native';
import { PlainText as Text } from './PlainText';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';

export interface ErrorBoundaryLabels {
  title: string;
  message: string;
  retry: string;
}

export interface ErrorBoundaryProps {
  /** Custom fallback UI to render when an error occurs */
  fallback?: ReactNode;
  /** Called when an error is caught — use for crash reporting (e.g. Sentry) */
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
  /** Localized labels for the default error screen */
  labels?: ErrorBoundaryLabels;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/**
 * The default error screen. A function component so it can translate its own texts: the class
 * cannot call useTranslation. i18n is up by then: the apps boot it when AppProviders loads, before
 * the first render.
 */
function DefaultErrorScreen({ labels, onRetry }: { labels?: ErrorBoundaryLabels; onRetry: () => void }) {
  const { t } = useTranslation('common');
  const title = labels?.title ?? t('ui.error_boundary.title', { defaultValue: 'Algo salió mal' });
  const message =
    labels?.message ?? t('ui.error_boundary.message', { defaultValue: 'Ha ocurrido un error inesperado. Intenta de nuevo.' });
  const retry = labels?.retry ?? t('retry', { defaultValue: 'Reintentar' });

  return (
    <View className="flex-1 justify-center items-center bg-white dark:bg-cuban-dark-paper p-6">
      <View accessibilityElementsHidden className="w-20 h-20 rounded-full bg-primary-50 dark:bg-primary-500/15 items-center justify-center mb-4">
        <Ionicons name="warning-outline" size={40} color={colors.brand.orange} />
      </View>
      <Text className="text-lg font-semibold text-neutral-900 dark:text-neutral-50 mt-2">
        {title}
      </Text>
      <Text className="text-sm text-neutral-600 dark:text-neutral-400 mt-2 text-center">
        {message}
      </Text>
      <Pressable
        className="mt-6 px-6 py-3 bg-neutral-900 dark:bg-neutral-100 rounded-lg active:bg-neutral-800 dark:active:bg-neutral-200"
        onPress={onRetry}
        accessibilityRole="button"
        accessibilityLabel={retry}
      >
        <Text className="text-white dark:text-neutral-900 text-base font-semibold">
          {retry}
        </Text>
      </Pressable>
    </View>
  );
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(_error: Error): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('[ErrorBoundary]', error, errorInfo);
    this.props.onError?.(error, errorInfo);
  }

  private handleRetry = () => {
    this.setState({ hasError: false });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return <DefaultErrorScreen labels={this.props.labels} onRetry={this.handleRetry} />;
    }

    return this.props.children;
  }
}
