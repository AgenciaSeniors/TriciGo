import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, ActivityIndicator, Pressable, ScrollView, Share, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import Toast from 'react-native-toast-message';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { Input } from '@tricigo/ui/Input';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { SuccessOverlay } from '@tricigo/ui/motion';
import { GiftLoadError } from '@tricigo/ui/gift/GiftLoadError';
import { useGiftWallet } from '@tricigo/ui/gift/useGiftWallet';
import { colors } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { walletService } from '@tricigo/api/services/wallet';
import { formatTriciCoin, getErrorMessage, triggerHaptic, newGiftIdempotencyKey } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { GiftQrScanner } from '@/components/GiftQrScanner';

// QR generation is native-only (uses react-native-svg). On web we fall
// back to the text code + copy/share.
let QRCode: React.ComponentType<{ value: string; size?: number }> | null = null;
if (Platform.OS !== 'web') {
  try { QRCode = require('react-native-qrcode-svg').default; } catch { QRCode = null; }
}

type LookupMode = 'code' | 'phone';
type Recipient = { id: string; full_name: string };

/**
 * "Regalo" — send TriciCoin to another TriciGo user. Closed-loop:
 * the recipient must be an active user and the gifted balance is
 * spend-only (rides). Recipient lookup by shareable code (QR or typed)
 * or by phone. Mirrors the wallet/referral screen style.
 */
export default function GiftScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const userId = useAuthStore((s) => s.user?.id);
  const { code: codeParam } = useLocalSearchParams<{ code?: string }>();

  // null is unknown (loading, or the read failed), never 0.
  const {
    balance: { value: balance, failed: balanceFailed },
    code: { value: myCode, failed: codeFailed },
    reload,
  } = useGiftWallet(userId, 'customer_cash');

  const [mode, setMode] = useState<LookupMode>('code');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  /** The gift went through: the mark shows for a moment and the screen closes (TG-457). */
  const [sent, setSent] = useState(false);

  // Nothing to give only when the balance was read (TG-111): unknown is not 0.
  const canGive = balance !== null && balance > 0;
  const noBalance = balance !== null && balance <= 0;

  const applyFound = useCallback((found: Recipient | null) => {
    if (!found) {
      Toast.show({ type: 'error', text1: t('gift.recipient_not_found', { defaultValue: 'Usuario no encontrado' }) });
      return;
    }
    if (found.id === userId) {
      Toast.show({ type: 'error', text1: t('gift.cannot_self', { defaultValue: 'No puedes regalarte a ti mismo' }) });
      return;
    }
    setRecipient({ id: found.id, full_name: found.full_name });
    triggerHaptic('light');
  }, [userId, t]);

  const resolveByCode = useCallback(async (code: string) => {
    const c = code.trim();
    if (!c) return;
    setSearching(true);
    setRecipient(null);
    try {
      applyFound(await walletService.findUserByGiftCode(c));
    } catch (err) {
      Toast.show({ type: 'error', text1: getErrorMessage(err) });
    } finally {
      setSearching(false);
    }
  }, [applyFound]);

  const handleSearch = async () => {
    const q = query.trim();
    if (!q) return;
    if (mode === 'code') { void resolveByCode(q); return; }
    setSearching(true);
    setRecipient(null);
    try {
      applyFound(await walletService.findUserByPhone(q));
    } catch (err) {
      Toast.show({ type: 'error', text1: getErrorMessage(err) });
    } finally {
      setSearching(false);
    }
  };

  // Deep link / QR: tricigo://gift/<code> opens this screen with ?code=,
  // which auto-resolves the recipient.
  useEffect(() => {
    if (codeParam) {
      setMode('code');
      setQuery(codeParam);
      void resolveByCode(codeParam);
    }
  }, [codeParam, resolveByCode]);

  const handleScanned = useCallback((code: string) => {
    setMode('code');
    setQuery(code);
    void resolveByCode(code);
  }, [resolveByCode]);

  const numericAmount = parseInt(amount, 10);
  const amountValid = Number.isFinite(numericAmount) && numericAmount > 0;
  // With an unknown balance nothing can be sent.
  const canSend = amountValid && balance !== null && numericAmount <= balance;

  // One key per attempt (00518). It survives a retry — this send has no
  // timeout, so an error can surface long after the RPC already committed,
  // and replaying with the same key returns the original transfer instead of
  // debiting twice. It is discarded whenever the recipient, amount or note
  // changes, because replaying a key after an edit would resend the OLD gift
  // and silently drop the correction.
  const idempotencyKeyRef = useRef<string | null>(null);
  useEffect(() => {
    idempotencyKeyRef.current = null;
  }, [recipient?.id, amount, note]);

  const navigation = useNavigation();
  const leaveAfterGift = () => {
    // The person went somewhere else meanwhile (a push opened another screen):
    // going back now would close that one. The form is left clean instead.
    if (!navigation.isFocused()) {
      setSent(false);
      setAmount('');
      setNote('');
      return;
    }
    // Opened from a gift QR with the app closed, there is nothing to go back to.
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/wallet');
  };

  const handleSend = async () => {
    if (!userId || !recipient || !canSend || sent) return;
    if (!idempotencyKeyRef.current) idempotencyKeyRef.current = newGiftIdempotencyKey();
    setSubmitting(true);
    try {
      // Client "Regalar" gifts from the passenger wallet (customer_cash) — the
      // one shown on this screen. Passing it explicitly avoids the role-based
      // fallback debiting tricicoin for users who are also drivers.
      await walletService.sendGift(
        userId,
        recipient.id,
        numericAmount,
        note.trim() || undefined,
        'customer_cash',
        idempotencyKeyRef.current,
      );
      triggerHaptic('light');
      Toast.show({
        type: 'success',
        text1: t('gift.success_title', { defaultValue: '¡Regalo enviado!' }),
        text2: t('gift.success_msg', {
          defaultValue: 'Le enviaste {{amount}} a {{name}}',
          amount: formatTriciCoin(numericAmount),
          name: recipient.full_name,
        }),
      });
      setSent(true);
    } catch (err) {
      Toast.show({ type: 'error', text1: getErrorMessage(err) });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyCode = async () => {
    if (!myCode) return;
    try {
      // Lazy + guarded: a dev-client build that doesn't bundle the
      // expo-clipboard native module would otherwise throw at import time
      // and break the whole gift route. Fall back to the share sheet.
      const Clipboard = require('expo-clipboard');
      await Clipboard.setStringAsync(myCode);
      Toast.show({ type: 'success', text1: t('copied', { defaultValue: 'Copiado' }) });
      triggerHaptic('light');
    } catch {
      await handleShareCode();
    }
  };

  const handleShareCode = async () => {
    if (!myCode) return;
    try {
      await Share.share({
        message: t('gift.share_code_message', {
          defaultValue: 'Envíame un regalo en TriciGo con mi código: {{code}}',
          code: myCode,
        }),
      });
    } catch {
      /* user cancelled share */
    }
  };

  return (
    <View style={{ flex: 1 }}>
    <Screen bg="cuban" padded edges={SCREEN_EDGES_NO_BOTTOM}>
      <View className="pt-4 flex-1">
        <ScreenHeader title={t('gift.title', { defaultValue: 'Enviar regalo' })} onBack={() => router.back()} />

        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={{ paddingBottom: insets.bottom }}
        >
          {/* Balance */}
          <Card variant="filled" padding="md" className="mb-4 bg-primary-50">
            <View className="flex-row items-center justify-between">
              <Text variant="bodySmall" color="secondary">{t('gift.your_balance', { defaultValue: 'Tu saldo' })}</Text>
              {balance !== null ? (
                <Text variant="h4" color="primary">{formatTriciCoin(balance)}</Text>
              ) : !balanceFailed ? (
                <ActivityIndicator color={colors.primary[500]} />
              ) : null}
            </View>
            {balanceFailed ? (
              <GiftLoadError
                message={
                  balance === null
                    ? t('gift.balance_load_error', { defaultValue: 'No pudimos cargar tu saldo. Inténtalo de nuevo.' })
                    : t('gift.balance_last_known', { defaultValue: 'Último saldo conocido. No pudimos actualizarlo.' })
                }
                onRetry={reload}
              />
            ) : null}
          </Card>

          {/* Nothing to give: say it before the lookup, offer the wallet's recharge. */}
          {noBalance ? (
            <Card variant="outlined" padding="md" className="mb-4">
              <View className="flex-row items-center mb-2">
                <Ionicons name="wallet-outline" size={20} color={colors.primary[500]} />
                <Text variant="body" className="ml-2 font-semibold flex-1">
                  {t('gift.no_balance_title', { defaultValue: 'No tienes saldo para regalar' })}
                </Text>
              </View>
              <Text variant="bodySmall" color="secondary">
                {t('gift.no_balance_desc', {
                  defaultValue: 'Recarga TriciCoin para enviar un regalo. Puedes seguir recibiendo regalos con tu código.',
                })}
              </Text>
              <Button
                title={t('wallet.recharge_cta', { defaultValue: 'Recargar saldo' })}
                variant="primary"
                size="md"
                fullWidth
                onPress={() => router.push('/(tabs)/wallet')}
                className="mt-3"
              />
            </Card>
          ) : null}

          {/* Recipient lookup */}
          {!canGive ? null : !recipient ? (
            <Card variant="outlined" padding="md" className="mb-4">
              <Text variant="body" className="font-semibold mb-3">
                {t('gift.find_recipient', { defaultValue: '¿A quién le regalas?' })}
              </Text>
              <View className="flex-row mb-3">
                <Pressable
                  onPress={() => { setMode('code'); setQuery(''); }}
                  className={`flex-1 py-2 rounded-l-lg items-center ${mode === 'code' ? 'bg-primary-500' : 'bg-neutral-100 dark:bg-cuban-dark-elev2'}`}
                >
                  <Text variant="bodySmall" color="secondary" style={mode === 'code' ? { color: colors.brand.black } : undefined}>
                    {t('gift.by_code', { defaultValue: 'Código' })}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => { setMode('phone'); setQuery(''); }}
                  className={`flex-1 py-2 rounded-r-lg items-center ${mode === 'phone' ? 'bg-primary-500' : 'bg-neutral-100 dark:bg-cuban-dark-elev2'}`}
                >
                  <Text variant="bodySmall" color="secondary" style={mode === 'phone' ? { color: colors.brand.black } : undefined}>
                    {t('gift.by_phone', { defaultValue: 'Teléfono' })}
                  </Text>
                </Pressable>
              </View>
              <Input
                placeholder={mode === 'code' ? t('gift.code_placeholder', { defaultValue: 'Código del amigo' }) : '+53XXXXXXXX'}
                value={query}
                onChangeText={setQuery}
                autoCapitalize={mode === 'code' ? 'characters' : 'none'}
                keyboardType={mode === 'phone' ? 'phone-pad' : 'default'}
              />
              <Button
                title={t('gift.search', { defaultValue: 'Buscar' })}
                variant="outline"
                size="md"
                fullWidth
                onPress={handleSearch}
                loading={searching}
                disabled={!query.trim() || searching}
                className="mt-2"
              />
              {Platform.OS !== 'web' ? (
                <Pressable onPress={() => setScannerOpen(true)} className="flex-row items-center justify-center mt-3" hitSlop={8}>
                  <Ionicons name="qr-code-outline" size={18} color={colors.primary[500]} />
                  <Text variant="bodySmall" color="primary" className="ml-2 font-medium">
                    {t('gift.scan_qr', { defaultValue: 'Escanear QR' })}
                  </Text>
                </Pressable>
              ) : null}
            </Card>
          ) : (
            <Card variant="filled" padding="md" className="mb-4 flex-row items-center justify-between">
              <View className="flex-row items-center flex-1">
                <Ionicons name="person-circle-outline" size={36} color={colors.primary[500]} />
                <View className="ml-3 flex-1">
                  <Text variant="caption" color="tertiary">{t('gift.sending_to', { defaultValue: 'Le regalas a' })}</Text>
                  <Text variant="body" className="font-semibold" numberOfLines={1}>{recipient.full_name}</Text>
                </View>
              </View>
              <Pressable onPress={() => { setRecipient(null); setQuery(''); }}>
                <Text variant="bodySmall" color="primary">{t('gift.change', { defaultValue: 'Cambiar' })}</Text>
              </Pressable>
            </Card>
          )}

          {/* Amount + message */}
          {canGive && recipient ? (
            <Card variant="outlined" padding="md" className="mb-4">
              <Text variant="body" className="font-semibold mb-3">{t('gift.amount', { defaultValue: 'Monto del regalo' })}</Text>
              <Input
                placeholder="0"
                value={amount}
                onChangeText={(v) => setAmount(v.replace(/[^0-9]/g, ''))}
                keyboardType="number-pad"
              />
              {amount.length > 0 && (!amountValid || (balance !== null && !canSend)) ? (
                <Text variant="caption" color="error" className="mt-1">
                  {amountValid
                    ? t('gift.insufficient', { defaultValue: 'Saldo insuficiente' })
                    : t('gift.invalid_amount', { defaultValue: 'Monto inválido' })}
                </Text>
              ) : null}

              <Text variant="body" className="font-semibold mb-2 mt-4">{t('gift.message_optional', { defaultValue: 'Mensaje (opcional)' })}</Text>
              <Input
                placeholder={t('gift.message_placeholder', { defaultValue: '¡Feliz cumple!' })}
                value={note}
                onChangeText={setNote}
                maxLength={200}
              />

              <Button
                title={t('gift.send', { defaultValue: 'Enviar regalo' })}
                variant="primary"
                size="lg"
                fullWidth
                onPress={handleSend}
                loading={submitting}
                disabled={!canSend || submitting}
                className="mt-4"
              />
            </Card>
          ) : null}

          {/* My code to receive gifts */}
          <Card variant="filled" padding="lg" className="mb-6 mt-2 bg-primary-50 items-center">
            <Text variant="bodySmall" color="secondary" className="mb-2">
              {t('gift.my_code', { defaultValue: 'Tu código para recibir regalos' })}
            </Text>
            {myCode ? (
              <Pressable onPress={handleCopyCode} className="flex-row items-center mb-3">
                <Text variant="h2" color="primary" className="tracking-widest">{myCode}</Text>
                <Ionicons name="copy-outline" size={20} color={colors.primary[500]} style={{ marginLeft: 8 }} />
              </Pressable>
            ) : codeFailed ? (
              <View className="mb-3">
                <GiftLoadError message={t('gift.code_load_error', { defaultValue: 'No pudimos cargar tu código. Inténtalo de nuevo.' })} onRetry={reload} />
              </View>
            ) : (
              <ActivityIndicator color={colors.primary[500]} style={{ marginBottom: 12 }} />
            )}
            {QRCode && myCode ? (
              <View className="mb-3 p-3 bg-white rounded-2xl">
                <QRCode value={`tricigo://gift/${myCode}`} size={160} />
              </View>
            ) : null}
            <Button
              title={t('gift.share_my_code', { defaultValue: 'Compartir mi código' })}
              variant="outline"
              size="md"
              onPress={handleShareCode}
              disabled={!myCode}
            />
          </Card>
        </ScrollView>

        <GiftQrScanner visible={scannerOpen} onClose={() => setScannerOpen(false)} onScanned={handleScanned} />
      </View>
    </Screen>
      {sent ? <SuccessOverlay title={t('gift.success_title', { defaultValue: '¡Regalo enviado!' })} onDone={leaveAfterGift} /> : null}
    </View>
  );
}
