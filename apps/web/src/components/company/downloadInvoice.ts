import { invoiceService } from '@tricigo/api';
import { cubaTimeZone, formatPhoneForDisplay } from '@tricigo/utils';
import { stillSignedIn } from '@/lib/useSession';

/**
 * Reads the rides of one month ("2026-12") and saves the company's invoice as a
 * PDF. It has the names and phones of its people: it is not saved once `userId`
 * is no longer the account signed in.
 */
export async function downloadInvoice(accountId: string, monthKey: string, userId: string): Promise<void> {
  const [y, m] = monthKey.split('-').map(Number);
  const data = await invoiceService.generateMonthlyInvoice(accountId, y, m);

  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF();

  // Header
  doc.setFontSize(18);
  doc.text('TriciGo', 14, 20);
  doc.setFontSize(10);
  doc.text('Factura Corporativa', 14, 27);

  // Company info
  doc.setFontSize(11);
  doc.text(data.account_name, 14, 40);
  if (data.tax_id) doc.text(`NIT: ${data.tax_id}`, 14, 46);
  doc.text(`Contacto: ${formatPhoneForDisplay(data.contact_phone)}`, 14, data.tax_id ? 52 : 46);

  // Period
  doc.setFontSize(12);
  doc.text(`Período: ${data.period}`, 130, 40);
  doc.setFontSize(9);
  doc.text(`Generada: ${new Date(data.generated_at).toLocaleDateString('es-CU', { timeZone: cubaTimeZone(data.generated_at) })}`, 130, 46);

  // Table header
  const startY = 62;
  doc.setFillColor(240, 240, 240);
  doc.rect(14, startY, 182, 8, 'F');
  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.text('Fecha', 16, startY + 5.5);
  doc.text('Empleado', 50, startY + 5.5);
  doc.text('Teléfono', 110, startY + 5.5);
  doc.text('Monto TriciCoin', 160, startY + 5.5);

  // Table rows
  doc.setFont('helvetica', 'normal');
  let rowY = startY + 14;
  for (const item of data.items) {
    if (rowY > 270) {
      doc.addPage();
      rowY = 20;
    }
    doc.text(new Date(item.date).toLocaleDateString('es-CU', { day: '2-digit', month: 'short', timeZone: cubaTimeZone(item.date) }), 16, rowY);
    doc.text(item.employee_name.substring(0, 30), 50, rowY);
    doc.text(formatPhoneForDisplay(item.employee_phone), 110, rowY);
    doc.text(Math.round(item.fare_trc).toLocaleString('es-CU'), 160, rowY);
    rowY += 7;
  }

  // Totals
  rowY += 5;
  doc.setDrawColor(200, 200, 200);
  doc.line(14, rowY, 196, rowY);
  rowY += 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Total viajes: ${data.total_rides}`, 14, rowY);
  doc.text(`Total: ${Math.round(data.total_trc).toLocaleString('es-CU')} TriciCoin`, 130, rowY);
  if (data.budget_trc > 0) {
    rowY += 7;
    doc.setFont('helvetica', 'normal');
    doc.text(`Presupuesto mensual: ${Math.round(data.budget_trc).toLocaleString('es-CU')} TriciCoin`, 14, rowY);
  }

  await stillSignedIn(userId);
  doc.save(`factura-${data.account_name.replace(/\s/g, '_')}-${data.period.replace(/\s/g, '_')}.pdf`);
}
