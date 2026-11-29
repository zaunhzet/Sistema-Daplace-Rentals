import type { LiquidationReport } from '../types';
import { guaranteeDisplayCode, reservationDisplayCode } from '../../../shared/utils/displayCodes';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const INK = '17352F';
const MUTED = '64748B';
const GREEN = '147D64';
const PALE_GREEN = 'EAF7F1';
const BLUE = '1D4ED8';
const PALE_BLUE = 'EAF2FF';
const RED = 'B42332';
const PALE_RED = 'FDECEF';
const AMBER = '92400E';
const PALE_AMBER = 'FFF6E5';
const LINE = 'E5E7EB';

export function liquidationFilename(report: LiquidationReport): string {
  const property = report.propiedad.nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48)
    .replace(/-$/g, '') || 'Propiedad';
  const period = `${report.periodo.anio}-${String(report.periodo.mes).padStart(2, '0')}`;
  return `Liquidacion-${property}-${period}.xlsx`;
}

export async function createLiquidationWorkbook(report: LiquidationReport): Promise<Blob> {
  // Se carga solo cuando el usuario descarga el archivo; no aumenta el JS inicial.
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Daplace Rentals';
  workbook.subject = `Liquidación de ${report.propiedad.nombre} · ${report.periodo.etiqueta}`;
  const sheet = workbook.addWorksheet('Liquidación', {
    views: [{ state: 'frozen', ySplit: 3 }],
    pageSetup: {
      paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.35, right: 0.35, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
    },
    properties: { defaultRowHeight: 22 },
  });
  sheet.columns = [
    { width: 17 }, { width: 19 }, { width: 22 }, { width: 22 },
    { width: 24 }, { width: 24 }, { width: 19 },
  ];
  sheet.headerFooter.oddFooter = 'Daplace Rentals · Liquidación de propietario &P / &N';

  const currency = report.moneda.toUpperCase() === 'PEN' ? '"S/ "#,##0.00;[Red]("S/ "#,##0.00)' :
    report.moneda.toUpperCase() === 'USD' ? '"US$ "#,##0.00;[Red]("US$ "#,##0.00)' :
      `"${report.moneda} "#,##0.00;[Red]("${report.moneda} "#,##0.00)`;
  const fill = (color: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: `FF${color}` } });
  const text = (color = INK, bold = false, size = 11) => ({ name: 'Aptos', color: { argb: `FF${color}` }, bold, size });
  const band = (rowNumber: number, color: string) => {
    for (let col = 1; col <= 7; col += 1) sheet.getRow(rowNumber).getCell(col).fill = fill(color);
  };
  const section = (rowNumber: number, title: string, subtitle?: string) => {
    sheet.mergeCells(rowNumber, 1, rowNumber, 7);
    const cell = sheet.getCell(rowNumber, 1);
    cell.value = title;
    cell.font = text('FFFFFF', true, 12);
    cell.fill = fill(INK);
    cell.alignment = { vertical: 'middle', indent: 1 };
    sheet.getRow(rowNumber).height = 30;
    if (subtitle) {
      sheet.mergeCells(rowNumber + 1, 1, rowNumber + 1, 7);
      const note = sheet.getCell(rowNumber + 1, 1);
      note.value = subtitle;
      note.font = text(MUTED, false, 10);
      note.alignment = { vertical: 'middle', indent: 1, wrapText: true };
      sheet.getRow(rowNumber + 1).height = 25;
    }
  };
  const tableHeader = (rowNumber: number, labels: string[]) => {
    labels.forEach((label, index) => {
      const cell = sheet.getRow(rowNumber).getCell(index + 1);
      cell.value = label;
      cell.fill = fill(PALE_GREEN);
      cell.font = text(INK, true, 10);
      cell.alignment = { vertical: 'middle', wrapText: true };
      cell.border = { bottom: { style: 'thin', color: { argb: `FF${GREEN}` } } };
    });
    sheet.getRow(rowNumber).height = 30;
  };
  const dataRow = (rowNumber: number, values: Array<string | number | Date | null>, amount: number) => {
    const row = sheet.getRow(rowNumber);
    values.forEach((value, index) => { row.getCell(index + 1).value = value; });
    row.getCell(7).value = amount;
    row.getCell(7).numFmt = currency;
    row.getCell(7).font = text(INK, true, 11);
    row.getCell(7).alignment = { horizontal: 'right', vertical: 'middle' };
    row.font = text();
    row.getCell(7).font = text(INK, true, 11);
    row.height = 25;
    if (rowNumber % 2 === 0) band(rowNumber, 'F8FAF9');
    row.eachCell((cell) => {
      cell.alignment = { ...cell.alignment, vertical: 'middle' };
      cell.border = { bottom: { style: 'hair', color: { argb: `FF${LINE}` } } };
    });
  };
  const date = (value: string) => new Date(`${value}T00:00:00Z`);
  const formatDate = (rowNumber: number) => { sheet.getRow(rowNumber).getCell(1).numFmt = 'dd/mm/yyyy'; };
  const totalRow = (rowNumber: number, label: string, amount: number, color = PALE_GREEN) => {
    sheet.mergeCells(rowNumber, 1, rowNumber, 6);
    band(rowNumber, color);
    const row = sheet.getRow(rowNumber);
    row.getCell(1).value = label;
    row.getCell(1).font = text(INK, true);
    row.getCell(1).alignment = { indent: 1, vertical: 'middle' };
    row.getCell(7).value = amount;
    row.getCell(7).numFmt = currency;
    row.getCell(7).font = text(INK, true);
    row.getCell(7).alignment = { horizontal: 'right', vertical: 'middle' };
    row.height = 29;
  };

  sheet.mergeCells('A1:G2');
  const title = sheet.getCell('A1');
  title.value = 'LIQUIDACIÓN DE PROPIETARIO';
  title.font = text('FFFFFF', true, 19);
  title.fill = fill(INK);
  title.alignment = { vertical: 'middle', indent: 1 };
  sheet.getRow(1).height = 23;
  sheet.getRow(2).height = 23;
  sheet.mergeCells('A3:G3');
  const subtitle = sheet.getCell('A3');
  subtitle.value = `DAPLACE RENTALS  ·  ${report.periodo.etiqueta.toUpperCase()}`;
  subtitle.font = text(GREEN, true, 10);
  subtitle.alignment = { vertical: 'middle', indent: 1 };
  sheet.getRow(3).height = 25;

  const metadata = [
    ['PROPIEDAD', report.propiedad.nombre],
    ['PROPIETARIO', report.propiedad.propietarioNombre],
    ['DIRECCIÓN', report.propiedad.direccion],
    ['PERÍODO', report.periodo.etiqueta],
    ['MONEDA', report.moneda],
  ];
  metadata.forEach(([label, value], index) => {
    const rowNumber = index + 5;
    sheet.getCell(rowNumber, 1).value = label;
    sheet.getCell(rowNumber, 1).font = text(MUTED, true, 10);
    sheet.mergeCells(rowNumber, 2, rowNumber, 7);
    sheet.getCell(rowNumber, 2).value = value;
    sheet.getCell(rowNumber, 2).font = text(INK, index === 0);
    sheet.getRow(rowNumber).height = 23;
  });

  section(11, 'RESUMEN FINANCIERO');
  const summary: Array<[string, number, string]> = [
    ['Ingresos conciliados', report.resumen.totalIngresos, PALE_GREEN],
    ['Gastos deducibles', report.resumen.totalGastos, 'F8FAF9'],
    ['Balance neto', report.resumen.balanceNeto, PALE_BLUE],
    ['Garantías en custodia', report.resumen.garantiasEnCustodia, PALE_AMBER],
  ];
  summary.forEach(([label, amount, color], index) => totalRow(12 + index, label, amount, color));
  sheet.mergeCells('A16:G16');
  sheet.getCell('A16').value = 'Las garantías son fondos en custodia y no forman parte de los ingresos ni del balance neto.';
  sheet.getCell('A16').font = text(AMBER, false, 10);
  sheet.getCell('A16').alignment = { indent: 1, vertical: 'middle' };
  sheet.getRow(16).height = 25;

  let row = 18;
  section(row, `INGRESOS CONCILIADOS  ·  ${report.ingresos.length} registros`);
  tableHeader(++row, ['FECHA', 'RESERVA', 'CONCEPTO', 'MEDIO', 'RECIBE', 'REFERENCIA', 'MONTO']);
  for (const income of report.ingresos) {
    row += 1;
    const recipient = income.beneficiarioTipo === 'DAPLACE' ? 'Daplace' :
      income.beneficiarioTipo === 'PROPIETARIO' ? income.beneficiarioNombre || report.propiedad.propietarioNombre :
        income.beneficiarioNombre || 'No indicado';
    dataRow(row, [date(income.fechaPago), reservationDisplayCode({ id: income.reservaId, codigo: income.reservaCodigo }),
      income.concepto, income.metodoPago, recipient, income.referenciaOperacion], income.monto);
    formatDate(row);
    const recipientCell = sheet.getCell(row, 5);
    recipientCell.fill = fill(income.beneficiarioTipo === 'DAPLACE' ? PALE_BLUE : income.beneficiarioTipo === 'PROPIETARIO' ? PALE_RED : 'F1F5F9');
    recipientCell.font = text(income.beneficiarioTipo === 'DAPLACE' ? BLUE : income.beneficiarioTipo === 'PROPIETARIO' ? RED : MUTED, true, 10);
  }
  if (report.ingresos.length === 0) {
    sheet.mergeCells(++row, 1, row, 7);
    sheet.getCell(row, 1).value = 'No hay ingresos conciliados en este período.';
    sheet.getCell(row, 1).font = text(MUTED);
  }
  totalRow(++row, 'TOTAL DE INGRESOS', report.resumen.totalIngresos);

  row += 2;
  section(row, `GASTOS DEDUCIBLES  ·  ${report.gastos.length} registros`);
  tableHeader(++row, ['FECHA', 'CATEGORÍA', 'DESCRIPCIÓN', '', 'PAGADO POR', '', 'MONTO']);
  for (const expense of report.gastos) {
    row += 1;
    dataRow(row, [date(expense.fechaGasto), expense.categoria, expense.titulo, null, expense.pagadoPor, null], expense.monto);
    formatDate(row);
    sheet.mergeCells(row, 3, row, 4);
    sheet.mergeCells(row, 5, row, 6);
  }
  if (report.gastos.length === 0) {
    sheet.mergeCells(++row, 1, row, 7);
    sheet.getCell(row, 1).value = 'No hay gastos deducibles en este período.';
    sheet.getCell(row, 1).font = text(MUTED);
  }
  totalRow(++row, 'TOTAL DE GASTOS', report.resumen.totalGastos, 'F8FAF9');

  row += 2;
  section(row, `GARANTÍAS EN CUSTODIA  ·  ${report.garantias.length} registros`, 'Solo informativo. Estos fondos no se suman a los ingresos.');
  row += 2;
  tableHeader(row, ['GARANTÍA', 'RESERVA', 'ESTADO', '', '', '', 'MONTO']);
  for (const guarantee of report.garantias) {
    row += 1;
    dataRow(row, [guaranteeDisplayCode({ id: guarantee.garantiaId, codigo: guarantee.garantiaCodigo, reservaCodigo: guarantee.reservaCodigo }),
      reservationDisplayCode({ id: guarantee.reservaId, codigo: guarantee.reservaCodigo }), guarantee.estado, null, null, null], guarantee.monto);
    sheet.mergeCells(row, 3, row, 6);
  }
  if (report.garantias.length === 0) {
    sheet.mergeCells(++row, 1, row, 7);
    sheet.getCell(row, 1).value = 'No hay garantías en custodia en este período.';
    sheet.getCell(row, 1).font = text(MUTED);
  }
  totalRow(++row, 'TOTAL EN CUSTODIA', report.resumen.garantiasEnCustodia, PALE_AMBER);
  sheet.pageSetup.printArea = `A1:G${row}`;

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([new Uint8Array(buffer).buffer as ArrayBuffer], { type: XLSX_MIME });
}
