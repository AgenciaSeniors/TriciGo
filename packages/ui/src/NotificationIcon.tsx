import React, { type ComponentProps } from 'react';
import { View } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { colors } from '@tricigo/theme';
import type { AppNotification, NotificationType } from '@tricigo/types';
import { supportTicketId } from '@tricigo/utils/supportTicketPush';

type Drawing =
  | { set: 'ionicons'; name: ComponentProps<typeof Ionicons>['name'] }
  | { set: 'mci'; name: ComponentProps<typeof MaterialCommunityIcons>['name'] };

const ion = (name: ComponentProps<typeof Ionicons>['name']): Drawing => ({ set: 'ionicons', name });
const mci = (name: ComponentProps<typeof MaterialCommunityIcons>['name']): Drawing => ({ set: 'mci', name });

/**
 * What each notice is about, for the inbox of both apps. A Record: a new
 * NotificationType does not compile without its drawing here.
 *
 * All of them are orange, so the drawing is what tells one from another: two
 * types share one only when they are about the same thing. A ride is a map and
 * not a car, because most rides are a triciclo or a moto (TG-84).
 */
const DRAWINGS: Record<NotificationType, Drawing> = {
  ride: ion('map'),
  ride_offer: ion('map'),
  ride_matching: ion('map'),
  proximity: ion('navigate'),
  ride_updates: ion('navigate'),
  chat: ion('chatbubble'),
  scheduled_ride: ion('calendar'),
  delivery: ion('cube'),
  payment: ion('card'),
  wallet_recharge: ion('arrow-down-circle'),
  wallet_credit: ion('arrow-down-circle'),
  wallet_debit: ion('arrow-up-circle'),
  wallet_recharge_refund: ion('arrow-undo'),
  wallet_v2_migration: ion('wallet'),
  lost_item: ion('search'),
  // Not a mark in a circle: next to `system`, in one color, they are the same.
  dispute_update: mci('scale-balance'),
  sos: ion('warning'),
  promo: ion('gift'),
  partner_coupon: ion('gift'),
  announcement: ion('megaphone'),
  campaign: ion('megaphone'),
  blog: ion('newspaper'),
  news: ion('newspaper'),
  system: ion('information-circle'),
};

/**
 * The vehicle an offer names in its own data (notify_driver_new_offer, 00356),
 * or null. Nothing is read from the server to learn it. `mensajeria` goes to
 * every vehicle, so it names none.
 */
function vehicleDrawing({ type, data }: Pick<AppNotification, 'type' | 'data'>): Drawing | null {
  if (type !== 'ride' && type !== 'ride_offer') return null;
  const service = data?.service_type;
  if (typeof service !== 'string') return null;
  if (service.startsWith('triciclo_')) return mci('rickshaw');
  if (service.startsWith('moto_')) return mci('motorbike');
  if (service === 'auto_standard' || service === 'auto_confort') return ion('car');
  return null;
}

function drawingOf(notification: Pick<AppNotification, 'type' | 'data'>): Drawing {
  // Support's answer is stored as `system`: with the same drawing it looked like any other message of ours.
  if (supportTicketId(notification.data)) return ion('help-buoy');
  // The server can write a type that this version of the app does not know. Own keys only: 'constructor' is not one.
  const known = Object.prototype.hasOwnProperty.call(DRAWINGS, notification.type);
  return vehicleDrawing(notification) ?? (known ? DRAWINGS[notification.type] : DRAWINGS.system);
}

/**
 * The brand orange on a soft orange. An icon needs 3:1: in light it is 3.06:1,
 * and a stronger box (primary 100) leaves it at 2.7:1. In dark, the theme's
 * light orange on the tint of the menus: 5.5:1 or more, also on an unread row.
 */
const COLORS = {
  light: { icon: colors.brand.orange, box: colors.primary[50] },
  dark: { icon: colors.primary[400], box: 'rgba(255, 77, 0, 0.15)' },
} as const;

/** The size of the web inbox's box. */
const BOX = { width: 36, height: 36, borderRadius: 11 } as const;

export interface NotificationIconProps {
  notification: Pick<AppNotification, 'type' | 'data'>;
  /** The scheme the page is painted with, which is not always the phone's: the driver's inbox is light. */
  scheme: 'light' | 'dark';
}

/** The icon of a notice in the inbox, the same in the rider and the driver app. */
export function NotificationIcon({ notification, scheme }: NotificationIconProps) {
  const { icon, box } = COLORS[scheme];
  const drawing = drawingOf(notification);
  return (
    <View
      style={{ ...BOX, alignItems: 'center', justifyContent: 'center', backgroundColor: box }}
    >
      {drawing.set === 'mci'
        ? <MaterialCommunityIcons name={drawing.name} size={20} color={icon} />
        : <Ionicons name={drawing.name} size={20} color={icon} />}
    </View>
  );
}
