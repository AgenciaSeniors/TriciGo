'use client';

import HomeClient from '@/app/HomeClient';
import { HabanaJourney } from './HabanaJourney';

export default function JourneyHome() {
  return <HomeClient opening={<HabanaJourney />} />;
}
