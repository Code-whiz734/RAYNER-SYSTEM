import ExcelJS from 'exceljs';

function resolvedValue(value) {
  if (value && typeof value === 'object') {
    if (value instanceof Date) return value;
    if ('result' in value) return value.result;
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('');
    if ('text' in value) return value.text;
  }
  return value;
}

function cellText(cell) {
  const value = resolvedValue(cell.value);
  if (value instanceof Date) return value.toISOString();
  return String(cell.text ?? value ?? '').trim();
}

function getColumns(sheet) {
  const columns = [];
  sheet.getRow(1).eachCell((cell, index) => {
    const header = cellText(cell);
    if (header) columns.push({ index, header });
  });
  return columns;
}

export async function inspectContributionWorkbook(file) {
  if (!file || !file.name.toLowerCase().endsWith('.xlsx')) {
    throw new Error('Choose an .xlsx workbook.');
  }
  if (file.size > 5 * 1024 * 1024) throw new Error('The workbook must be 5 MB or smaller.');

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(await file.arrayBuffer());
  } catch {
    throw new Error('The selected file could not be read as an Excel workbook.');
  }
  if (workbook.worksheets.length === 0) throw new Error('The workbook does not contain any worksheets.');
  const sheets = workbook.worksheets.map((sheet) => ({ name: sheet.name, columns: getColumns(sheet) }))
    .filter((sheet) => sheet.columns.length > 0);
  if (sheets.length === 0) throw new Error('The workbook does not contain a worksheet with column headers in its first row.');
  return sheets;
}

function parseMonth(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getUTCFullYear();
    return year >= 1900 ? `${year}-${String(value.getUTCMonth() + 1).padStart(2, '0')}` : '';
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000);
    const year = date.getUTCFullYear();
    return year >= 1900 ? `${year}-${String(date.getUTCMonth() + 1).padStart(2, '0')}` : '';
  }
  const text = String(value ?? '').trim();
  let match = text.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?$/);
  if (match && Number(match[1]) >= 1900 && Number(match[2]) >= 1 && Number(match[2]) <= 12) {
    return `${match[1]}-${String(Number(match[2])).padStart(2, '0')}`;
  }
  match = text.match(/^(\d{1,2})[-/.](\d{4})$/);
  if (match && Number(match[2]) >= 1900 && Number(match[1]) >= 1 && Number(match[1]) <= 12) {
    return `${match[2]}-${String(Number(match[1])).padStart(2, '0')}`;
  }
  const date = new Date(text);
  if (!Number.isNaN(date.getTime()) && date.getFullYear() >= 1900 && /[a-z]/i.test(text)) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }
  return '';
}

function parseAmount(value) {
  const resolved = resolvedValue(value);
  if (typeof resolved === 'number') return resolved;
  const text = String(resolved ?? '').replace(/(?:KSh|KES)/gi, '').replace(/[,\s]/g, '');
  return text ? Number(text) : Number.NaN;
}

export async function parseContributionWorkbook(file, mapping) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.getWorksheet(mapping.sheetName);
  if (!sheet) throw new Error('The selected worksheet is no longer available.');

  const records = [];
  const issues = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const identifier = cellText(row.getCell(Number(mapping.memberColumn)));
    const monthValue = resolvedValue(row.getCell(Number(mapping.monthColumn)).value);
    const amountValue = resolvedValue(row.getCell(Number(mapping.amountColumn)).value);
    const note = mapping.noteColumn ? cellText(row.getCell(Number(mapping.noteColumn))) : '';
    if (![identifier, monthValue, amountValue, note].some((value) => String(value ?? '').trim())) return;

    const month = parseMonth(monthValue);
    const amount = parseAmount(amountValue);
    const rowIssues = [];
    if (!identifier) rowIssues.push('member identifier is blank');
    if (!month) rowIssues.push('month must be a date or use YYYY-MM format');
    if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) rowIssues.push('contribution amount must be between 0 and 10,000,000');
    if (note.length > 180) rowIssues.push('note is longer than 180 characters');
    if (rowIssues.length) {
      issues.push(`Row ${rowNumber}: ${rowIssues.join(', ')}.`);
      return;
    }

    records.push({
      identifier,
      matchBy: mapping.matchBy,
      month,
      amount: Math.round(amount * 100) / 100,
      note,
      sourceRow: rowNumber
    });
  });

  if (issues.length) throw new Error(issues.slice(0, 20).join(' '));
  if (records.length === 0) throw new Error('The selected worksheet does not contain any contribution rows.');
  if (records.length > 10000) throw new Error('Import at most 10,000 contribution rows at a time.');
  return records;
}
