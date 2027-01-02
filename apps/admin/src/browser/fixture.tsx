// The shared pieces of the panel, inside its real shell, with the longest texts they get, and whole
// pages drawn with them. ?show= picks what the page holds.
import { useEffect, useState, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { Car, Users } from 'lucide-react';
import '@/app/globals.css';
import { AdminShell } from '@/components/layout/AdminShell';
import AnnouncementsPage from '@/app/announcements/page';
import AssistantPage from '@/app/assistant/page';
import BlogPage from '@/app/blog/page';
import ContentPage from '@/app/content/page';
import DriverFaqsPage from '@/app/content/driver-faqs/page';
import DriverCancellationsPage from '@/app/driver-cancellations/page';
import FunnelPage from '@/app/funnel/page';
import LaunchPulsePage from '@/app/launch-pulse/page';
import MissedRidesPage from '@/app/missed-rides/page';
import MotoDeportivaPage from '@/app/moto-deportiva/page';
import PoisPage from '@/app/pois/page';
import PromotionsPage from '@/app/promotions/page';
import ReportsPage from '@/app/reports/page';
import RidesPage from '@/app/rides/page';
import SettingsPage from '@/app/settings/page';
import SupportPage from '@/app/support/page';
import UndeliveredParcelsPage from '@/app/undelivered-parcels/page';
import VehicleReviewPage from '@/app/vehicle-review/page';
import WalletPage from '@/app/wallet/page';
import GiftsPage from '@/app/wallet/gifts/page';
import ReceiptsPage from '@/app/wallet/receipts/page';
import { DashboardHero } from '@/components/dashboard/DashboardHero';
import { KPI_GRID, KpiCard } from '@/components/dashboard/KpiCard';
import { SectionCard } from '@/components/dashboard/SectionCard';
import { DataTable, type DataColumn, type SortState } from '@/components/data/DataTable';
import type { PaginationState } from '@/components/data/DataTablePagination';
import { FilterBar } from '@/components/data/FilterBar';
import { StatusBadge } from '@/components/data/StatusBadge';
import { ActionsMenu } from '@/components/ui/ActionsMenu';
import { AdjustWalletModal } from '@/components/ui/AdjustWalletModal';
import { AdminBreadcrumb } from '@/components/ui/AdminBreadcrumb';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { AdminEmptyState } from '@/components/ui/AdminEmptyState';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { useToast } from '@/components/ui/AdminToast';
import { SendGiftModal } from '@/components/ui/SendGiftModal';
import PartnerPhotoCropper from '@/components/PartnerPhotoCropper';
import { PageTitle } from '@/components/panel/PageTitle';
import { RecordPagination } from '@/components/panel/RecordRides';
import ServiceTypesPage from '@/app/settings/service-types/page';
import ZonesPage from '@/app/settings/zones/page';
import LiveMapPage from '@/app/live-map/page';

const LONG_NAME = 'María de los Ángeles Fernández-Villaverde Rodríguez de la Caridad';
const LONG_MAIL = 'mariadelosangelesfernandezvillaverderodriguez@correoelectronico.example';

interface Row { id: string; name: string; mail: string; phone: string; fare: string; status: string }

const ROWS: Row[] = [
  { id: 'r1', name: LONG_NAME, mail: LONG_MAIL, phone: '+53 5555 0100', fare: '1,234,567 CUP', status: 'in_progress' },
  { id: 'r2', name: 'Ana', mail: 'ana@correo.example', phone: '', fare: '0 CUP', status: 'searching' },
  { id: 'r3', name: '', mail: '', phone: '+1 202 555 0140', fare: '850 CUP', status: 'canceled' },
];

const COLUMNS: DataColumn<Row>[] = [
  { id: 'name', header: 'Pasajero', primary: true, sortKey: 'name', cell: (r) => (
    // As in Empresas: a chip next to the name.
    <span className="inline-flex items-center gap-2">{r.name || 'Sin nombre'}<span className="rounded-full bg-surface-sunken px-1.5 text-[0.625rem] font-semibold uppercase">Flota</span></span>
  ) },
  { id: 'mail', header: 'Correo electrónico', secondary: true, truncate: { maxWidth: '12rem' }, cell: (r) => r.mail || '—' },
  { id: 'phone', header: 'Teléfono de contacto', mono: true, cell: (r) => r.phone || '—' },
  { id: 'fare', header: 'Tarifa estimada', align: 'right', sortKey: 'fare', cell: (r) => r.fare },
  { id: 'status', header: 'Estado', cell: (r) => <StatusBadge domain="ride" status={r.status} /> },
];

/** The sizes of tailwind.config.ts, as the pages write them. */
const TITLES = {
  page: 'text-page md:text-page-lg', hero: 'text-page-md md:text-page-xl', '3xl': 'text-3xl', '2xl': 'text-2xl',
  'title-lg': 'text-title-lg', 'title-md': 'text-title-md', title: 'text-title', 'title-sm': 'text-title-sm', eyebrow: 'text-eyebrow',
  9: 'text-9', 9.5: 'text-9.5', 10: 'text-10', 10.5: 'text-10.5', 11: 'text-11', 11.5: 'text-11.5', 12: 'text-12', 12.5: 'text-12.5', 13: 'text-13', 13.5: 'text-13.5', 14: 'text-14', 15: 'text-15',
};

function Titles() {
  return (
    <div className="flex flex-col gap-5">
      <DashboardHero name="maria.angeles" />
      {/* An address without dots: its whole first part is one word, wider than the card with large text. */}
      <DashboardHero name="maximilianomartinezcuba@correo.example" />
      {Object.entries(TITLES).map(([size, look]) => <h2 key={size} data-size={size} className={`font-display font-semibold ${look}`}>Viajes</h2>)}
      <SettingsPage />
    </div>
  );
}

function List({ state }: { state: string }) {
  const [sort, setSort] = useState<SortState | null>({ columnId: 'name', direction: 'asc' });
  const [page, setPage] = useState<PaginationState>({ page: state === 'past-end' ? 8 : 1, pageSize: 20, total: 1240 });
  const [search, setSearch] = useState('');
  const [cleared, setCleared] = useState(false);
  const [checked, setChecked] = useState('');
  const { showToast } = useToast();
  if (state === 'titles') return <Titles />;
  if (state === 'moto') return <MotoDeportivaPage />;
  if (state === 'support') return <SupportPage />;
  return (
    <div className="flex flex-col gap-5">
      <AdminBreadcrumb items={[{ label: 'Conductores', href: '/drivers' }, { label: LONG_NAME }]} />
      <PageTitle eyebrow="Gente · cuenta">{LONG_NAME}</PageTitle>
      <div className={KPI_GRID}>
        <KpiCard label="Viajes completados" value="2,501,934" unit="CUP" icon={Car} delta={12.5} hint="frente a los últimos 7 días" />
        <KpiCard label="Choferes aprobados" value="No disponible" tone="success" icon={Users} delta={-10} deltaUnit="points" />
        <KpiCard label="Sin conductor" value="—" tone="warning" delta={null} href="/missed-rides" />
        <KpiCard label="Promociones" value="0" tone="primary" delta={0} trend={[1, 4, 2, 8]} />
      </div>
      <FilterBar
        tabs={[{ id: 'all', label: 'Todos los estados', count: 1240 }, { id: 'review', label: 'Pendientes de aprobación', count: 5 }]}
        activeTab="all"
        onTabChange={() => {}}
        search={{ value: search, onChange: setSearch, placeholder: 'Buscar por nombre, teléfono o matrícula' }}
        activeFilterCount={2}
        actions={<button type="button" className="min-h-11 rounded-lg border border-line px-3 text-sm">Exportar CSV</button>}
      >
        <label className="text-sm">Provincia <select className="min-h-11 rounded-lg border border-line bg-surface"><option>La Habana</option></select></label>
      </FilterBar>
      <DataTable
        columns={COLUMNS}
        rows={state === 'list' ? ROWS : []}
        keyField="id"
        loading={state === 'loading'}
        error={state === 'error' ? 'La base de datos no respondió a tiempo.' : null}
        onRetry={() => showToast('error', 'No se pudo volver a leer la lista.')}
        empty={{ icon: Users, title: 'Todavía no hay conductores registrados', body: 'Aparecen aquí cuando alguien termina su registro en la app.' }}
        filtered={state === 'filtered' && !cleared}
        onClearFilters={() => setCleared(true)}
        rowHref={(r) => `/drivers/${r.id}`}
        rowActions={[
          { label: 'Asistir', tone: 'primary', onClick: (r) => setChecked(`asistir ${r.id}`) },
          { label: 'Suspender', tone: 'danger', onClick: (r) => setChecked(`suspender ${r.id}`) },
        ]}
        sort={sort}
        onSortChange={setSort}
        pagination={page}
        onPaginationChange={setPage}
        pageSizes={[20, 50, 100]}
      />
      {/* As in the lists of Soporte, Disputas and Objetos perdidos: a state next to a long title. */}
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1 rounded-xl border border-line p-[16px]">
        <span className="min-w-0 flex-[1_1_6rem] truncate text-sm">El conductor no llegó y me cobraron el viaje completo</span>
        <StatusBadge domain="lost_item" status="driver_notified" />
      </div>
      <output data-testid="row-action">{checked}</output>
      <SectionCard eyebrow="Resultado" title="Documentos pendientes de verificación" description="Lo que falta para aprobar a esta persona.">
        <AdminErrorBanner message="No se pudieron cargar los documentos del conductor." onRetry={() => {}} />
        <AdminEmptyState icon="📄" title="Sin documentos" description="Esta persona no ha subido ninguno." />
      </SectionCard>
    </div>
  );
}

function Windows() {
  const [open, setOpen] = useState('');
  const [reason, setReason] = useState('');
  const { showToast } = useToast();
  const close = () => setOpen('');
  return (
    <div className="flex flex-col items-start gap-3">
      {[['confirm', 'Suspender conductor'], ['wallet', 'Ajustar saldo'], ['gift', 'Enviar regalo']].map(([id, label]) => (
        <button key={id} type="button" className="min-h-11 rounded-lg border border-line px-4 text-sm" onClick={() => setOpen(id!)}>{label}</button>
      ))}
      <button type="button" className="min-h-11 rounded-lg border border-line px-4 text-sm" onClick={() => {
        showToast('error', `No se pudo enviar el correo a ${LONG_MAIL}. Revisa la dirección e inténtalo de nuevo.`);
        showToast('warning', 'El conductor quedó aprobado, pero no se le pudo acreditar el bono.');
        showToast('success', 'Guardado');
      }}>
        Mostrar avisos
      </button>
      <ActionsMenu label="Más acciones" items={[
        { key: 'reject', label: 'Rechazar la solicitud del conductor', onSelect: () => setOpen('confirm') },
        { key: 'delete', label: 'Eliminar la cuenta', tone: 'danger', onSelect: () => setOpen('confirm') },
      ]} />
      <a href="#detras" className="inline-flex min-h-11 items-center">Un enlace detrás de la ventana</a>

      <AdminConfirmModal
        open={open === 'confirm'}
        title={`¿Suspender a ${LONG_NAME}?`}
        message="Sale de línea y deja de recibir viajes. Su viaje en curso no se cancela y su billetera no cambia."
        confirmLabel="Suspender conductor"
        variant="danger"
        inputValue={reason}
        onInputChange={setReason}
        inputPlaceholder="Motivo de la suspensión"
        confirmDisabled={reason.trim().length < 3}
        // New functions on every key: the focus must stay in the field.
        onConfirm={() => showToast('error', 'No se pudo suspender al conductor.')}
        onCancel={() => close()}
      />
      <AdjustWalletModal open={open === 'wallet'} loading={false} isDriver userName={LONG_NAME} onConfirm={close} onCancel={close} />
      <SendGiftModal open={open === 'gift'} loading={false} onConfirm={close} onCancel={close} />
    </div>
  );
}

/** A photo of 1200 x 1200: the window of 340 x 128 leaves out more than half of its height. */
function Crop() {
  const [file, setFile] = useState<File>();
  useEffect(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 1200 });
    canvas.toBlob((blob) => setFile(new File([blob!], 'foto.png', { type: 'image/png' })));
  }, []);
  return file ? <PartnerPhotoCropper file={file} aspectW={340} aspectH={128} onCancel={() => {}} onConfirm={() => {}} /> : null;
}

/** The history of a record: three pages, each one read from a server that takes a moment. */
function History() {
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  return (
    <SectionCard title="Viajes recientes como pasajero">
      <RecordPagination page={page} next={page < 2} loading={loading} onPage={(next) => {
        setPage(next);
        setLoading(true);
        setTimeout(() => setLoading(false), 80);
      }} />
    </SectionCard>
  );
}

const PAGES: Record<string, ComponentType> = {
  'live-map': LiveMapPage,
  windows: Windows, crop: Crop, history: History, 'service-types': ServiceTypesPage, zones: ZonesPage,
  cancellations: DriverCancellationsPage, funnel: FunnelPage, pulse: LaunchPulsePage, missed: MissedRidesPage, rides: RidesPage,
  wallet: WalletPage, gifts: GiftsPage, receipts: ReceiptsPage,
  blog: BlogPage, announcements: AnnouncementsPage, promotions: PromotionsPage, content: ContentPage, assistant: AssistantPage, faqs: DriverFaqsPage,
  parcels: UndeliveredParcelsPage, vehicles: VehicleReviewPage, reports: ReportsPage, pois: PoisPage,
};
const show = new URLSearchParams(window.location.search).get('show') ?? 'list';
const Page = PAGES[show];
createRoot(document.getElementById('root')!).render(<AdminShell>{Page ? <Page /> : <List state={show} />}</AdminShell>);
