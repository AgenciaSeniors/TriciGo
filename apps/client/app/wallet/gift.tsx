import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, Pressable, ScrollView, Share, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import Toast from 'react-native-toast-message';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { Input } from '@tricigo/ui/Input';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { colors } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { referralService } from '@tricigo/api';
import { walletService } from '@tricigo/api/services/wallet';
import { formatTriciCoin, getErrorMessage, triggerHaptic, newGiftIdempotencyKey } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { GiftQrScanner } from '@/components/GiftQrScanner';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';

// QR generation is native-only (uses react-native-svg). On web we fall
// back to the text code + copy/share.
let QRCode: React.ComponentType<{ value: string; size?: number }> | null = null;
if (Platform.OS !== 'web') {
  try { QRCode = require('react-native-qrcode-svg').default; } catch { QRCode = null; }
}

type LookupMode = 'code' | 'phone';
type Recipient = { id: string; full_name: string };
// 'error' is a balance request that failed: it is not a balance of 0.
type BalanceState = 'loading' | 'ready' | 'error';

/**
 * "Regalo" — send TriciCoin to another TriciGo user. Closed-loop:
 * the recipient must be an active user and the gifted balance is
 * spend-only (rides). Recipient lookup by shareable code (QR or typed)
 * or by phone. Mirrors the wallet/referral screen style.
 */
export default function GiftScreen() {
  const { t } = useTranslation('common');
  const userId = useAuthStore((s) => s.user?.id);
  const { code: codeParam } = useLocalSearchParams<{ code?: string }>();

  const [balance, setBalance] = useState(0);
  const [balanceState, setBalanceState] = useState<BalanceState>('loading');
  const balanceStateRef = useRef<BalanceState>('loading');
  const balanceLoadRef = useRef(0);
  const [myCode, setMyCode] = useState('');

  const [mode, setMode] = useState<LookupMode>('code');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // A failed request used to leave the balance at 0, so the screen showed
  // "0 TC" for a balance it never read (TG-111). It is now its own state, with
  // a retry, and never reads as "no balance". A refresh on focus (back from
  // recharging) that fails keeps the balance already on screen. Only the
  // newest request writes, so a slow one cannot overwrite a later answer.
  const loadBalance = useCallback(async () => {
    if (!userId) return;
    const load = ++balanceLoadRef.current;
    const hadBalance = balanceStateRef.current === 'ready';
    const show = (next: BalanceState) => {
      balanceStateRef.current = next;
      setBalanceState(next);
    };
    if (!hadBalance) show('loading');
    try {
      const bal = await walletService.getBalance(userId, 'customer_cash');
      if (load !== balanceLoadRef.current) return;
      setBalance(bal.available);
      show('ready');
    } catch {
      if (load !== balanceLoadRef.current) return;
      if (!hadBalance) show('error');
    }
  }, [userId]);

  useRefreshOnFocus(loadBalance);

  // The code to receive gifts does not depend on the balance: a failed balance
  // request no longer hides it.
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    referralService
      .getOrCreateReferralCode(userId)
      .catch(() => '')
      .then((code) => {
        if (alive) setMyCode(code);
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  const canGive = balanceState === 'ready' && balance > 0;
  const noBalance = balanceState === 'ready' && balance <= 0;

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
  const amountValid = Number.isFinite(numericAmount) && numericAmount > 0 && numericAmount <= balance;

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

  const handleSend = async () => {
    if (!userId || !recipient || !amountValid) return;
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
      router.back();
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
    <Screen bg="cuban" padded>
      <View className="pt-4 flex-1">
        <ScreenHeader title={t('gift.title', { defaultValue: 'Enviar regalo' })} onBack={() => router.back()} />

        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {/* Balance */}
          {balanceState === 'error' ? (
            <Card variant="outlined" padding="md" className="mb-4">
              <View className="flex-row items-center">
                <Ionicons name="alert-circle-outline" size={20} color={colors.error.DEFAULT} />
                <Text variant="bodySmall" className="ml-2 flex-1">
                  {t('gift.balance_load_error', { defaultValue: 'No pudimos cargar tu saldo.' })}
                </Text>
              </View>
              <Button
                title={t('retry', { defaultValue: 'Reintentar' })}
                variant="outline"
                size="md"
                fullWidth
                onPress={() => void loadBalance()}
                className="mt-3"
              />
            </Card>
          ) : (
            <Card variant="filled" padding="md" className="mb-4 bg-primary-50 flex-row items-center justify-between">
              <Text variant="bodySmall" color="secondary">{t('gift.your_balance', { defaultValue: 'Tu saldo' })}</Text>
              <Text variant="h4" color="primary">{balanceState === 'ready' ? formatTriciCoin(balance) : '…'}</Text>
            </Card>
          )}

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
                  className={`flex-1 py-2 rounded-l-lg items-center ${mode === 'code' ? 'bg-primary-500' : 'bg-gray-100'}`}
                >
                  <Text variant="bodySmall" style={{ color: mode === 'code' ? '#fff' : colors.neutral[600] }}>
                    {t('gift.by_code', { defaultValue: 'Código' })}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => { setMode('phone'); setQuery(''); }}
                  className={`flex-1 py-2 rounded-r-lg items-center ${mode === 'phone' ? 'bg-primary-500' : 'bg-gray-100'}`}
                >
                  <Text variant="bodySmall" style={{ color: mode === 'phone' ? '#fff' : colors.neutral[600] }}>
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
              {amount.length > 0 && !amountValid ? (
                <Text variant="caption" style={{ color: colors.error.DEFAULT }} className="mt-1">
                  {numericAmount > balance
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
                disabled={!amountValid || submitting}
                className="mt-4"
              />
            </Card>
          ) : null}

          {/* My code to receive gifts */}
          <Card variant="filled" padding="lg" className="mb-6 mt-2 bg-primary-50 items-center">
            <Text variant="bodySmall" color="secondary" className="mb-2">
              {t('gift.my_code', { defaultValue: 'Tu código para recibir regalos' })}
            </Text>
            <Pressable onPress={handleCopyCode} className="flex-row items-center mb-3">
              <Text variant="h2" color="primary" className="tracking-widest">{myCode || '...'}</Text>
              {myCode ? (
                <Ionicons name="copy-outline" size={20} color={colors.primary[500]} style={{ marginLeft: 8 }} />
              ) : null}
            </Pressable>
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
  );
}
