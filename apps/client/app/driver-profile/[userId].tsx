import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { DriverProfileScreen } from '@/components/DriverProfileScreen';

export default function DriverProfilePage() {
  const { userId, rideId } = useLocalSearchParams<{ userId: string; rideId?: string }>();
  return <DriverProfileScreen driverUserId={userId} rideId={rideId} />;
}
