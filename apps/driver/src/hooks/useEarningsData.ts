/**
 * useEarningsData — extracted from apps/driver/app/(tabs)/earnings.tsx
 * for PR-A.
 *
 * Encapsulates the entire earnings-screen fetch layer:
 *   - Critical (parallel): driver_cash balance, period trip history,
 *     commission_rate config, review summary.
 *   - Deferred (best-effort, after critical): quest progress + driver
 *     stats. Failures here don't block initial render.
 *   - Trend comparison (best-effort, after critical): previous-period
 *     trip history → totals.
 *   - Pagination of recent driver_cash transactions, gated by an
 *     external `expanded` flag so we only fetch when the user asks.
 *
 * Returns the same data shape the inline implementation owned, so the
 * orchestrator can keep its render code unchanged.
 *
 * The movements are read one page after the other: "Ver más" asks for the
 * next page only once the one before it is on screen, and a refresh re-reads
 * the pages on screen without freeing a page still being read (below).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Toast from 'react-native-toast-message';
import i18next from 'i18next';
import { walletService } from '@tricigo/api/services/wallet';
import { driverService } from '@tricigo/api/services/driver';
import { reviewService } from '@tricigo/api/services/review';
import { questService } from '@tricigo/api/services/quest';
import type { Ride, QuestWithProgress, LedgerTransaction } from '@tricigo/types';
import { appendNewById } from '@tricigo/utils';
import { useDriverStore } from '@/stores/driver.store';
import { tripNetEarnings } from '@/utils/tripNetEarnings';

export type Period = 'day' | 'week' | 'month';

/** Movements read per "Ver más". */
const TX_PAGE_SIZE = 10;
/** Maximum rows returned by get_my_wallet_transactions (migration 00729). */
const TX_RPC_MAX_ROWS = 1000;

export type TransactionWithAmount = LedgerTransaction & {
  ledger_entries: { account_id: string; amount: number }[];
};

export interface DriverStats {
  acceptanceRate: number;
  cancellationRate: number;
  completionRate: number;
  ridesThisWeek: number;
  ridesThisMonth: number;
  avgResponseTimeS: number | null;
  matchScore: number;
}

export function getDateRange(period: Period): { start: Date; end: Date } {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  switch (period) {
    case 'day': {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      return { start, end };
    }
    case 'week': {
      const dayOfWeek = now.getDay();
      const monday = new Date(now);
      monday.setDate(now.getDate() - ((dayOfWeek + 6) % 7));
      monday.setHours(0, 0, 0, 0);
      return { start: monday, end };
    }
    case 'month': {
      const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      return { start, end };
    }
  }
}

function getPreviousDateRange(period: Period): { start: Date; end: Date } {
  const current = getDateRange(period);
  const durationMs = current.end.getTime() - current.start.getTime();
  return {
    start: new Date(current.start.getTime() - durationMs - 1),
    end: new Date(current.start.getTime() - 1),
  };
}

interface UseEarningsDataArgs {
  userId: string | undefined;
  driverProfileId: string | undefined;
  period: Period;
  /** True when the recent-activity section is expanded — gates tx fetches. */
  txExpanded: boolean;
}

export interface UseEarningsDataResult {
  loading: boolean;
  refreshing: boolean;
  balance: number;
  periodTrips: Ride[];
  commissionRate: number;
  avgRating: number | null;
  totalReviews: number;
  totalTripsCount: number;
  todayEarnings: number;
  prevPeriodEarnings: number | null;
  quests: QuestWithProgress[];
  driverStats: DriverStats | null;
  transactions: TransactionWithAmount[];
  /** The driver's tricicoin account id — for per-account amount math in the UI. */
  txAccountId: string | null;
  txHasMore: boolean;
  txLoading: boolean;
  /** Load the next page of recent activity. */
  loadMoreTransactions: () => void;
  /** Pull-to-refresh and focus handler: refetches all primary data and re-reads the movements on screen. */
  refetch: () => void;
}

export function useEarningsData({
  userId,
  driverProfileId,
  period,
  txExpanded,
}: UseEarningsDataArgs): UseEarningsDataResult {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [balance, setBalance] = useState(0);
  const [txAccountId, setTxAccountId] = useState<string | null>(null);
  const [periodTrips, setPeriodTrips] = useState<Ride[]>([]);
  const [commissionRate, setCommissionRate] = useState(0.15);
  const [avgRating, setAvgRating] = useState<number | null>(null);
  const [totalReviews, setTotalReviews] = useState(0);
  const [totalTripsCount, setTotalTripsCount] = useState(0);
  const [todayEarnings, setTodayEarnings] = useState(0);
  const [prevPeriodEarnings, setPrevPeriodEarnings] = useState<number | null>(null);
  const [quests, setQuests] = useState<QuestWithProgress[]>([]);
  const [driverStats, setDriverStats] = useState<DriverStats | null>(null);

  const [transactions, setTransactions] = useState<TransactionWithAmount[]>([]);
  const [txHasMore, setTxHasMore] = useState(true);
  // The movements, TX_PAGE_SIZE at a time. `shown` is the last page in the list
  // (-1: none yet) and `asked` the page being read, equal to `shown` when none
  // is. The refresh and "Ver más" shared one `txLoading`: with a page pending, a
  // refresh emptied the list and its read of the first page was skipped, so the
  // pending page landed alone; and a tap with a page pending, or after one that
  // failed, moved the page on without reading it, skipping that page.
  const [txPages, setTxPagesState] = useState({ shown: -1, asked: -1 });
  const txPagesRef = useRef(txPages);
  const setTxPages = useCallback((next: { shown: number; asked: number }) => {
    txPagesRef.current = next;
    setTxPagesState(next);
  }, []);
  // Reads go on screen in the order they started: an older one that answers
  // after a newer one is dropped. A collapsed refresh starts the list over.
  const txSeqRef = useRef(0);
  const txAppliedSeqRef = useRef(0);
  const txGenerationRef = useRef(0);
  const txExpandedRef = useRef(txExpanded);
  txExpandedRef.current = txExpanded;

  const fetchData = useCallback(async () => {
    if (!userId || !driverProfileId) return;
    try {
      const { start, end } = getDateRange(period);

      // Critical data — fetch in parallel (4 calls → renders immediately)
      const [balanceData, trips, commRateStr, ratingData] = await Promise.all([
        // 00300: single-wallet driver model. Antes leía driver_cash (-60k
        // de deuda backfilled BUG-211). Ahora lee tricicoin que es el
        // wallet único: recibe recargas NETOPIA + se debita comisión al
        // completar ride. Match con lo que muestra QuotaCard via
        // get_driver_quota_status que también lee tricicoin.
        walletService.getBalance(userId, 'tricicoin'),
        driverService.getTripHistoryByDateRange(
          driverProfileId,
          start.toISOString(),
          end.toISOString(),
        ),
        walletService.getConfigValue('commission_rate').catch(() => null),
        reviewService.getReviewSummary(userId).catch(() => null),
      ]);

      setBalance(balanceData.available);
      setPeriodTrips(trips);

      // Today's earnings — filter from existing data instead of a second API call.
      // BUG-fare-audit B5: sum NET (fare − commission + tip) via tripNetEarnings
      // so the dashboard total matches what the driver actually takes home.
      // Previously summed gross `final_fare_cup`, which misrepresented earnings
      // by ~15% (the commission) and ignored tips entirely.
      if (period === 'day') {
        let todayTotal = 0;
        for (const trip of trips) todayTotal += tripNetEarnings(trip, commissionRate);
        setTodayEarnings(todayTotal);
      } else {
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        let todayTotal = 0;
        for (const trip of trips) {
          const completedAt = new Date(trip.completed_at ?? trip.created_at);
          if (completedAt >= todayStart) {
            todayTotal += tripNetEarnings(trip, commissionRate);
          }
        }
        setTodayEarnings(todayTotal);
      }

      const parsedRate = commRateStr ? parseFloat(String(commRateStr).replace(/"/g, '')) : NaN;
      setCommissionRate(!isNaN(parsedRate) && parsedRate > 0 && parsedRate < 1 ? parsedRate : 0.15);

      // Total trips — use cached profile from store (no extra API call)
      const driverProfileData = useDriverStore.getState().profile;
      setTotalTripsCount(driverProfileData?.total_rides_completed ?? driverProfileData?.total_rides ?? 0);

      if (ratingData) {
        setAvgRating(ratingData.average_rating);
        setTotalReviews(ratingData.total_reviews);
      }
    } catch (err) {
      console.error('Error fetching earnings:', err);
      Toast.show({
        type: 'error',
        text1: i18next.t('driver:earnings.load_error', { defaultValue: 'Error cargando ganancias' }),
        text2: i18next.t('driver:earnings.load_error_hint', { defaultValue: 'Desliza para reintentar' }),
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }

    // Non-critical data — deferred (doesn't block initial render)
    try {
      const [questData, stats] = await Promise.all([
        questService.getDriverQuestProgress(driverProfileId).catch(() => null),
        driverService.getDriverStats(driverProfileId).catch(() => null),
      ]);
      if (questData) setQuests(questData);
      if (stats) setDriverStats(stats);
    } catch { /* non-critical */ }

    // Previous period for trend comparison — deferred
    try {
      const prev = getPreviousDateRange(period);
      const prevTrips = await driverService.getTripHistoryByDateRange(
        driverProfileId,
        prev.start.toISOString(),
        prev.end.toISOString(),
      );
      let prevTotal = 0;
      for (const trip of prevTrips) {
        // BUG-fare-audit B5: sum net (matches the today/dashboard accumulator).
        prevTotal += tripNetEarnings(trip, commissionRate);
      }
      // Without a subsidy that could not be read the trend would compare a wrong total.
      const unread = (prevTrips as { promo_subsidy_cup?: number | null }[]).some((trip) => trip.promo_subsidy_cup === null);
      setPrevPeriodEarnings(unread ? null : prevTotal);
    } catch {
      setPrevPeriodEarnings(null);
    }
  }, [userId, driverProfileId, period]);

  useEffect(() => {
    setLoading(true);
    fetchData();
  }, [fetchData]);

  /**
   * Reads one page of movements, or with `reread` pages 0..page in batches.
   * A page goes in only right after the one before it; a re-read only if it
   * covers every page on screen. A re-read never ends the wait of a page being
   * read: if it fails, that page still lands, and if it covers it, the page's
   * own answer is dropped as older.
   */
  const readTransactions = useCallback(async (page: number, reread: boolean) => {
    if (!userId) return;
    const generation = txGenerationRef.current;
    const seq = ++txSeqRef.current;
    if (!reread) setTxPages({ shown: txPagesRef.current.shown, asked: page });
    let applied = false;
    try {
      // Driver wallet is `tricicoin` (single-wallet model since 00300). The old
      // `driver_cash` is the deprecated/frozen Gen-A wallet — reading it showed
      // stale entries while hiding ALL recent activity (tips, commissions, ride
      // payments, cargo bonus). Switch to tricicoin to match the main wallet.
      const account = await walletService.getAccount(userId, 'tricicoin');
      if (!account) return;
      const limit = reread ? (page + 1) * TX_PAGE_SIZE : TX_PAGE_SIZE;
      // The service derives the offset from page * pageSize. Keep the batch
      // size uniform, splitting the requested rows evenly to limit overfetch.
      const batchSize = Math.ceil(limit / Math.ceil(limit / TX_RPC_MAX_ROWS));
      const firstBatch = reread ? 0 : page;
      let data: TransactionWithAmount[] = [];
      let coveredRows = 0;
      let hasMore = true;
      for (let batch = firstBatch; coveredRows < limit && hasMore; batch++) {
        const rows = (await walletService.getTransactions(account.id, batch, batchSize)) as TransactionWithAmount[];
        if (generation !== txGenerationRef.current || seq <= txAppliedSeqRef.current) return;

        const remaining = limit - coveredRows;
        const covered = rows.length > remaining ? rows.slice(0, remaining) : rows;
        data = batch === firstBatch ? covered : appendNewById(data, covered);
        coveredRows += covered.length;
        hasMore = rows.length === batchSize || rows.length > remaining;
      }

      const { shown, asked } = txPagesRef.current;
      if (reread ? page < shown : shown !== page - 1) return;
      const nextShown = reread ? Math.max(0, Math.ceil(coveredRows / TX_PAGE_SIZE) - 1) : page;
      txAppliedSeqRef.current = seq;
      setTxAccountId(account.id);
      // A movement that lands on top between two pages shifts the next one: keep
      // the first copy (hasMore counts the page as it came).
      setTransactions((prev) => (reread || page === 0 ? data : appendNewById(prev, data)));
      setTxHasMore(hasMore);
      setTxPages({ shown: nextShown, asked: asked > page ? asked : nextShown });
      applied = true;
    } catch {
      // silent fail — non-critical
    } finally {
      // A page that did not land can be asked for again ("Ver más" reads it, not the next one).
      if (!reread && !applied && generation === txGenerationRef.current) {
        const { shown, asked } = txPagesRef.current;
        if (asked === page && shown < page) setTxPages({ shown, asked: shown });
      }
    }
  }, [userId, setTxPages]);

  const refetch = useCallback(() => {
    setRefreshing(true);
    if (txExpandedRef.current) {
      // Re-read the movements on screen and the pending page, keeping the old
      // list up until all the batches finish.
      void readTransactions(Math.max(txPagesRef.current.asked, 0), true);
    } else {
      // Collapsed: start over from the first page when it opens.
      txGenerationRef.current++;
      setTransactions([]);
      setTxPages({ shown: -1, asked: -1 });
      setTxHasMore(true);
    }
    fetchData();
  }, [fetchData, readTransactions, setTxPages]);

  // The first page, when the section opens.
  useEffect(() => {
    if (!txExpanded) return;
    const { shown, asked } = txPagesRef.current;
    if (shown < 0 && asked < 0) void readTransactions(0, false);
  }, [txExpanded, readTransactions]);

  const loadMoreTransactions = useCallback(() => {
    // From the ref: a second tap in the same frame sees the page being read.
    const { shown, asked } = txPagesRef.current;
    if (!txHasMore || shown < 0 || asked !== shown) return;
    void readTransactions(shown + 1, false);
  }, [txHasMore, readTransactions]);

  const txLoading = txPages.asked > txPages.shown;

  return {
    loading,
    refreshing,
    balance,
    periodTrips,
    commissionRate,
    avgRating,
    totalReviews,
    totalTripsCount,
    todayEarnings,
    prevPeriodEarnings,
    quests,
    driverStats,
    transactions,
    txAccountId,
    txHasMore,
    txLoading,
    loadMoreTransactions,
    refetch,
  };
}
