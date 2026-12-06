import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { inspectContributionWorkbook, parseContributionWorkbook } from '../src/contributionImport.js';

async function workbookFile(headers, rows) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Payments');
  sheet.addRow(headers);
  rows.forEach((row) => sheet.addRow(row));
  const buffer = await workbook.xlsx.writeBuffer();
  return {
    name: 'contributions.xlsx',
    size: buffer.byteLength,
    arrayBuffer: async () => buffer
  };
}

test('inspects headers and parses contribution rows across months', async () => {
  const file = await workbookFile(
    ['Member email', 'Paid amount', 'Month', 'Comment'],
    [
      ['ada@example.com', 'KSh 1,200.50', new Date(Date.UTC(2025, 9, 1)), 'October payment'],
      ['ben@example.com', 250, '2026-03', '']
    ]
  );

  const sheets = await inspectContributionWorkbook(file);
  assert.deepEqual(sheets[0].columns.map((column) => column.header), ['Member email', 'Paid amount', 'Month', 'Comment']);

  const records = await parseContributionWorkbook(file, {
    sheetName: 'Payments',
    memberColumn: '1',
    matchBy: 'email',
    amountColumn: '2',
    monthColumn: '3',
    noteColumn: '4'
  });
  assert.deepEqual(records, [
    { identifier: 'ada@example.com', matchBy: 'email', month: '2025-10', amount: 1200.5, note: 'October payment', sourceRow: 2 },
    { identifier: 'ben@example.com', matchBy: 'email', month: '2026-03', amount: 250, note: '', sourceRow: 3 }
  ]);
});

test('rejects invalid month or contribution amounts with row numbers', async () => {
  const file = await workbookFile(
    ['Member name', 'Amount', 'Month'],
    [['Ada Member', 10000001, 'not-a-month']]
  );

  await assert.rejects(parseContributionWorkbook(file, {
    sheetName: 'Payments',
    memberColumn: '1',
    matchBy: 'name',
    amountColumn: '2',
    monthColumn: '3',
    noteColumn: ''
  }), /Row 2: month must be a date or use YYYY-MM format, contribution amount must be between 0 and 10,000,000/);
});
