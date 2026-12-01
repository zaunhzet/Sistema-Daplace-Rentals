import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { MOCK_LIQUIDATION_REPORT } from '../src/features/reports/services/reportService';
import { createLiquidationWorkbook, liquidationFilename } from '../src/features/reports/services/liquidationWorkbook';

test('La liquidación Excel conserva los importes y distingue ingresos de garantías', async () => {
  const report = {
    ...MOCK_LIQUIDATION_REPORT,
    propiedad: { ...MOCK_LIQUIDATION_REPORT.propiedad, nombre: 'Casa Bela Vista' },
    periodo: { mes: 11, anio: 2026, etiqueta: 'Noviembre 2026' },
  };
  assert.equal(liquidationFilename(report), 'Liquidacion-Casa-Bela-Vista-2026-11.xlsx');

  const blob = await createLiquidationWorkbook(report);
  assert.equal(blob.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await blob.arrayBuffer()));
  const sheet = workbook.getWorksheet('Liquidación');
  assert.ok(sheet);
  assert.equal(sheet.getCell('B5').value, 'Casa Bela Vista');
  assert.equal(sheet.getCell('G12').value, 4800);
  assert.equal(sheet.getCell('G13').value, 620);
  assert.equal(sheet.getCell('G14').value, 4180);
  assert.equal(sheet.getCell('G15').value, 800);
  assert.match(sheet.getCell('G14').numFmt, /#,##0\.00/);
  assert.equal(sheet.getCell('E20').value, 'Daplace');
  assert.equal(sheet.getCell('E21').value, 'Propietario');
  assert.notDeepEqual(sheet.getCell('E20').fill, sheet.getCell('E21').fill);
  assert.equal(sheet.getCell('G23').value, 4800);
});
