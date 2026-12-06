import ExcelJS from 'exceljs';

function styleHeader(sheet) {
  const header = sheet.getRow(1);
  header.height = 24;
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF17345C' } };
    cell.alignment = { vertical: 'middle' };
  });
}

function downloadWorkbook(workbook, filename) {
  return workbook.xlsx.writeBuffer().then((buffer) => {
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  });
}

export async function exportExcelFile({ filename, sheetName, columns, rows }) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'RAYNER SYSTEM';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet(sheetName);
  sheet.columns = columns.map((column) => ({
    header: column.header,
    key: column.key,
    width: column.width || 20,
    style: column.currency ? { numFmt: '"KSh" #,##0.00' } : undefined
  }));
  sheet.addRows(rows);
  sheet.autoFilter = { from: 'A1', to: `${String.fromCharCode(64 + columns.length)}1` };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  styleHeader(sheet);
  await downloadWorkbook(workbook, filename);
}

export async function downloadMemberImportTemplate() {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'RAYNER SYSTEM';
  const members = workbook.addWorksheet('Members');
  members.columns = [
    { header: 'Name', key: 'name', width: 28 },
    { header: 'Phone', key: 'phone', width: 20 },
    { header: 'Email', key: 'email', width: 34 },
    { header: 'Temporary password', key: 'password', width: 26 },
    { header: 'Opening balance (KSh)', key: 'openingBalance', width: 24, style: { numFmt: '"KSh" #,##0.00' } }
  ];
  members.autoFilter = { from: 'A1', to: 'E1' };
  members.views = [{ state: 'frozen', ySplit: 1 }];
  styleHeader(members);
  const instructions = workbook.addWorksheet('Instructions');
  instructions.addRows([
    ['Member import template'],
    ['Fill one member per row on the Members sheet. Delete blank rows before import.'],
    ['Required columns are Name, Phone, Email, and Temporary password. Passwords must be at least 8 characters.'],
    ['Opening balance (KSh) is optional and defaults to 0.'],
    ['Imports are limited to 200 rows. Duplicate email addresses are rejected.']
  ]);
  instructions.getColumn(1).width = 95;
  styleHeader(instructions);
  await downloadWorkbook(workbook, 'rayner-system-member-import-template.xlsx');
}

export async function parseMemberImportFile(file) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount < 2) throw new Error('The workbook has no member rows.');

  const normalize = (value) => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const headerMap = new Map();
  sheet.getRow(1).eachCell((cell, column) => headerMap.set(normalize(cell.text || cell.value), column));
  const findColumn = (...names) => names.map(normalize).map((name) => headerMap.get(name)).find(Boolean);
  const nameColumn = findColumn('name', 'member name');
  const phoneColumn = findColumn('phone', 'phone number');
  const emailColumn = findColumn('email', 'email address');
  const passwordColumn = findColumn('temporary password', 'password');
  const balanceColumn = findColumn('opening balance ksh', 'opening balance', 'account balance ksh');
  if (!nameColumn || !phoneColumn || !emailColumn || !passwordColumn) {
    throw new Error('Required columns are Name, Phone, Email, and Temporary password. Use the import template for the correct headers.');
  }

  const rows = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const name = String(row.getCell(nameColumn).text || '').trim();
    const phone = String(row.getCell(phoneColumn).text || '').trim();
    const email = String(row.getCell(emailColumn).text || '').trim();
    const password = String(row.getCell(passwordColumn).text || '');
    const openingBalance = balanceColumn ? row.getCell(balanceColumn).value ?? 0 : 0;
    if (![name, phone, email, password, openingBalance].some((value) => String(value).trim())) return;
    rows.push({ name, phone, email, password, openingBalance });
  });
  if (rows.length === 0) throw new Error('The workbook has no member rows.');
  if (rows.length > 200) throw new Error('Import at most 200 member rows at a time.');
  return rows;
}
