import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SpreadsheetFile, Workbook } from '@oai/artifact-tool';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const inputPath = path.join(__dirname, 'admission_2025_by_school.json');
const outputPath = path.join(__dirname, '2025年上海中考名额分配到校分数线汇总.xlsx');

const payload = JSON.parse(await fs.readFile(inputPath, 'utf8'));
const rows = payload.rows;

function columnName(index) {
  let name = '';
  let value = index + 1;
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

function rangeAddress(rowCount, colCount) {
  return `A1:${columnName(colCount - 1)}${rowCount}`;
}

function setWidths(sheet, widths) {
  widths.forEach((width, index) => {
    sheet.getRangeByIndexes(0, index, 1, 1).format.columnWidthPx = width;
  });
}

function styleHeader(range) {
  range.format = {
    fill: '#155443',
    font: { bold: true, color: '#FFFFFF' },
    horizontalAlignment: 'center',
    verticalAlignment: 'center',
    wrapText: true,
  };
}

const workbook = Workbook.create();

const detailSheet = workbook.worksheets.add('汇总数据');
detailSheet.showGridLines = false;

const detailHeaders = [
  '年份',
  '录取区',
  '录取批次',
  '初中学校',
  '招生学校',
  '录取最低分',
  '语数外',
  '数学',
  '语文',
  '综合测试',
  '是否同分优待',
  '综合素质评价',
  '来源文件',
  '备注',
];

const detailValues = [
  detailHeaders,
  ...rows.map((row) => [
    row.year,
    row.district_name,
    row.batch_type,
    row.junior_high_name,
    row.school_name,
    row.score,
    row.chinese_math_english,
    row.math,
    row.chinese,
    row.comprehensive,
    row.same_score_preferential,
    row.quality_evaluation,
    row.source_file,
    row.source_row_type === 'short' ? 'PDF仅列出总分及同分优待' : '',
  ]),
];

detailSheet.getRangeByIndexes(0, 0, detailValues.length, detailHeaders.length).values = detailValues;
styleHeader(detailSheet.getRangeByIndexes(0, 0, 1, detailHeaders.length));
detailSheet.freezePanes.freezeRows(1);
detailSheet.tables.add(rangeAddress(detailValues.length, detailHeaders.length), true, 'AdmissionScoreDetail');
detailSheet.getRangeByIndexes(1, 5, rows.length, 6).format.numberFormat = '0.0';
detailSheet.getRangeByIndexes(1, 0, rows.length, 1).format.numberFormat = '0';
detailSheet.getRangeByIndexes(0, 0, detailValues.length, detailHeaders.length).format.verticalAlignment = 'center';
detailSheet.getRangeByIndexes(1, 5, rows.length, 7).format.horizontalAlignment = 'right';
setWidths(detailSheet, [70, 90, 120, 270, 300, 95, 85, 70, 70, 90, 110, 110, 130, 210]);

const districts = [...new Set(rows.map((row) => row.district_name))].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
const summaryRows = districts.map((district) => {
  const districtRows = rows.filter((row) => row.district_name === district);
  const scores = districtRows.map((row) => row.score).filter((score) => typeof score === 'number');
  const juniorCount = new Set(districtRows.map((row) => row.junior_high_name)).size;
  const seniorCount = new Set(districtRows.map((row) => row.school_name)).size;
  const maxScore = Math.max(...scores);
  const minScore = Math.min(...scores);
  const avgScore = scores.reduce((sum, score) => sum + score, 0) / scores.length;
  const shortCount = districtRows.filter((row) => row.source_row_type === 'short').length;

  return [
    district,
    districtRows.length,
    juniorCount,
    seniorCount,
    maxScore,
    minScore,
    Number(avgScore.toFixed(2)),
    shortCount,
  ];
});

const summarySheet = workbook.worksheets.add('按区统计');
summarySheet.showGridLines = false;
const summaryHeaders = [
  '录取区',
  '记录数',
  '初中学校数',
  '招生学校数',
  '最高分',
  '最低分',
  '平均分',
  '仅总分记录数',
];
const summaryValues = [summaryHeaders, ...summaryRows];
summarySheet.getRangeByIndexes(0, 0, summaryValues.length, summaryHeaders.length).values = summaryValues;
styleHeader(summarySheet.getRangeByIndexes(0, 0, 1, summaryHeaders.length));
summarySheet.freezePanes.freezeRows(1);
summarySheet.tables.add(rangeAddress(summaryValues.length, summaryHeaders.length), true, 'DistrictSummary');
summarySheet.getRangeByIndexes(1, 1, summaryRows.length, 7).format.numberFormat = '0.0';
summarySheet.getRangeByIndexes(1, 1, summaryRows.length, 3).format.numberFormat = '0';
summarySheet.getRangeByIndexes(1, 7, summaryRows.length, 1).format.numberFormat = '0';
summarySheet.getRangeByIndexes(0, 0, summaryValues.length, summaryHeaders.length).format.verticalAlignment = 'center';
setWidths(summarySheet, [90, 85, 100, 100, 85, 85, 85, 120]);

const notesSheet = workbook.worksheets.add('字段说明');
notesSheet.showGridLines = false;
const notes = [
  ['文件说明', '2025年上海市高中学校“名额分配到校”招生录取最低分数线汇总'],
  ['数据来源', '项目“数据”文件夹内各区 PDF 文件'],
  ['年份', '2025'],
  ['录取批次', '名额分配到校'],
  ['录取最低分', '含学业考总成绩和综合素质评价成绩'],
  ['语数外 / 数学 / 语文 / 综合测试', '末位录取考生成绩明细；PDF未提供时留空'],
  ['是否同分优待', 'PDF原始字段，值为“是”或“否”'],
  ['综合素质评价', 'PDF原始字段；PDF未提供时留空'],
  ['备注', '标记 PDF 中仅列出总分及同分优待的特殊记录'],
];
notesSheet.getRangeByIndexes(0, 0, notes.length, 2).values = notes;
styleHeader(notesSheet.getRange('A1:B1'));
notesSheet.getRange('A1:B9').format.verticalAlignment = 'center';
notesSheet.getRange('A1:B9').format.wrapText = true;
setWidths(notesSheet, [170, 560]);

const inspectSummary = await workbook.inspect({
  kind: 'table',
  range: '按区统计!A1:H18',
  include: 'values',
  tableMaxRows: 20,
  tableMaxCols: 8,
});
console.log(inspectSummary.ndjson);

const errorScan = await workbook.inspect({
  kind: 'match',
  searchTerm: '#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A',
  options: { useRegex: true, maxResults: 50 },
  summary: 'final formula error scan',
});
console.log(errorScan.ndjson);

const detailPreview = await workbook.render({
  sheetName: '汇总数据',
  range: 'A1:N30',
  scale: 1,
  format: 'png',
});
await fs.writeFile(
  path.join(__dirname, 'preview_detail.png'),
  new Uint8Array(await detailPreview.arrayBuffer()),
);

const summaryPreview = await workbook.render({
  sheetName: '按区统计',
  autoCrop: 'all',
  scale: 1,
  format: 'png',
});
await fs.writeFile(
  path.join(__dirname, 'preview_summary.png'),
  new Uint8Array(await summaryPreview.arrayBuffer()),
);

const notesPreview = await workbook.render({
  sheetName: '字段说明',
  autoCrop: 'all',
  scale: 1,
  format: 'png',
});
await fs.writeFile(
  path.join(__dirname, 'preview_notes.png'),
  new Uint8Array(await notesPreview.arrayBuffer()),
);

const output = await SpreadsheetFile.exportXlsx(workbook);
await output.save(outputPath);
console.log(outputPath);
