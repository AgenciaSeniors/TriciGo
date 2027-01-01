import React, { useEffect, useRef, useState } from 'react';
import { View, Pressable, Keyboard } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { Text } from '@tricigo/ui/Text';
import { Input } from '@tricigo/ui/Input';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { colors, TOUCH_TARGET_MIN, TOUCH_SPACING_MIN } from '@tricigo/theme';
import { ADDRESS_NOTES_MAX, trimNotes, triggerHaptic } from '@tricigo/utils';
import type { GeoPoint } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { useShownAddress } from '@/lib/useShownAddress';

interface AddressDetailsSheetProps {
  visible: boolean;
  target: 'pickup' | 'dropoff';
  /** The address the note belongs to — shown so the rider knows which end they are describing. */
  address: string;
  value?: string | null;
  onSave: (notes: string | null) => void;
  onClose: () => void;
}

/** Words riders reach for; tapping one appends it so the note is mostly taps. */
const QUICK_WORDS = ['Apto', 'Edificio', 'Timbre', 'Portón', 'Frente a', 'Al lado de'] as const;

/**
 * Height of the client tab bar above the safe area ((tabs)/_layout.tsx). The
 * sheet keeps this much room under its buttons: "Guardar" sat right over the
 * tab bar and a tap a bit low closed the sheet (TG-88).
 */
const TAB_BAR_CLEARANCE = 60;

// Measure each action at its label's natural width. A wrapped button can
// occupy a full line without squeezing the other label into half a row.
// Left and right, not paddingHorizontal: on a phone the px-8 of size "lg" is a
// paddingLeft and a paddingRight, and those win over paddingHorizontal.
const actionStyle = { flexGrow: 1, maxWidth: '100%', paddingLeft: 16, paddingRight: 16 } as const;

/**
 * Text typed but neither saved nor cancelled, per account, endpoint and point.
 * The home screen unmounts the sheet when it closes, so without this a tap
 * outside, Back or a stray tap lost the note (TG-88). In memory only: nothing
 * reaches the driver until "Guardar".
 */
const drafts = new Map<string, string>();

/**
 * The account keeps another rider on the same phone from seeing the note. The
 * point is the booking draft's coordinate, not its label: two pins far apart
 * can share a "Cerca de El Capitolio", and a dragged pin's label changes after
 * the point does.
 */
function draftKeyFor(userId: string, target: 'pickup' | 'dropoff', point: GeoPoint | null, address: string): string {
  const where = point ? `${point.latitude.toFixed(5)},${point.longitude.toFixed(5)}` : address;
  return `${userId}|${target}|${where}`;
}

/**
 * One free-text field per endpoint: number, apartment, landmark, how to get
 * in — everything the Cuban address structure carries and the geocoder's
 * string does not. Stored on the ride (00578) and shown to the driver while
 * heading to that endpoint; never in the offer push.
 */
export function AddressDetailsSheet({ visible, target, address, value, onSave, onClose }: AddressDetailsSheetProps) {
  const { t } = useTranslation('rider');
  const { shownAddress } = useShownAddress();
  const userId = useAuthStore((s) => s.user?.id ?? '');
  // The point the sheet describes: index.tsx passes its address from the same draft.
  const point = useRideStore((s) => s.draft[target]?.location ?? null);
  const currentKey = draftKeyFor(userId, target, point, address);
  // A late label keeps the coordinate key. A different account or point must
  // switch drafts even when the sheet stays mounted.
  const [draftKey, setDraftKey] = useState(currentKey);
  const [text, setText] = useState(() => drafts.get(currentKey) ?? value ?? '');
  const wasVisible = useRef(visible);
  useEffect(() => {
    if (visible && (!wasVisible.current || currentKey !== draftKey)) {
      setDraftKey(currentKey);
      setText(drafts.get(currentKey) ?? value ?? '');
    }
    wasVisible.current = visible;
  }, [visible, value, currentKey, draftKey]);

  // The keyboard already covers the tab bar: the gap is only needed without it.
  const [keyboardUp, setKeyboardUp] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardUp(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const changeText = (next: string) => {
    drafts.set(draftKey, next);
    setText(next);
  };

  const appendWord = (word: string) => {
    void triggerHaptic('light');
    const base = text.trimEnd();
    const next = base ? `${base} ${word} ` : `${word} `;
    if (next.length <= ADDRESS_NOTES_MAX) changeText(next);
  };

  const handleSave = () => {
    void triggerHaptic('light');
    drafts.delete(draftKey);
    onSave(trimNotes(text));
    onClose();
  };

  const handleCancel = () => {
    drafts.delete(draftKey);
    onClose();
  };

  return (
    <BottomSheet avoidKeyboard visible={visible} onClose={onClose}>
      <Text variant="h4" className="mb-1">
        {target === 'pickup'
          ? t('ride.details_title_pickup', { defaultValue: 'Detalles de la recogida' })
          : t('ride.details_title_dropoff', { defaultValue: 'Detalles del destino' })}
      </Text>
      <View className="flex-row items-center mb-3">
        <Ionicons name="location-outline" size={14} color={colors.neutral[500]} />
        <Text variant="caption" color="secondary" numberOfLines={2} className="ml-1 flex-1">
          {shownAddress(address)}
        </Text>
      </View>
      <Input
        multiline
        numberOfLines={3}
        maxLength={ADDRESS_NOTES_MAX}
        value={text}
        onChangeText={changeText}
        placeholder={t('ride.details_placeholder', { defaultValue: 'Ej: #302 apto 4, edificio azul, tocar el timbre' })}
        hint={t('ride.details_hint', { defaultValue: 'El conductor lo verá al ir hacia este punto' })}
        style={{ minHeight: 84, textAlignVertical: 'top' }}
        autoFocus
      />
      <Text variant="caption" color="tertiary" className="text-right mt-1">
        {text.length}/{ADDRESS_NOTES_MAX}
      </Text>
      <View className="flex-row flex-wrap mt-2" style={{ gap: TOUCH_SPACING_MIN }}>
        {QUICK_WORDS.map((word) => (
          <Pressable
            key={word}
            onPress={() => appendWord(word)}
            accessibilityRole="button"
            style={{ minWidth: TOUCH_TARGET_MIN, minHeight: TOUCH_TARGET_MIN, justifyContent: 'center', alignItems: 'center' }}
            className="px-3 py-1.5 rounded-full bg-neutral-100 dark:bg-cuban-dark-elev1"
          >
            <Text variant="caption" color="primary">{word}</Text>
          </Pressable>
        ))}
      </View>
      <View className="mt-4" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Button
          title={t('common:cancel', { defaultValue: 'Cancelar' })}
          variant="outline"
          size="lg"
          style={actionStyle}
          onPress={handleCancel}
        />
        <Button
          title={t('common:save', { defaultValue: 'Guardar' })}
          variant="primary"
          size="lg"
          style={actionStyle}
          onPress={handleSave}
        />
      </View>
      {!keyboardUp && <View testID="address-details-tabbar-clearance" style={{ height: TAB_BAR_CLEARANCE }} />}
    </BottomSheet>
  );
}
