import { fileURLToPath } from 'node:url';
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from 'docx';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';

const regular = fileURLToPath(import.meta.resolve('@fontsource/manrope/files/manrope-latin-400-normal.woff'));
const bold = fileURLToPath(import.meta.resolve('@fontsource/manrope/files/manrope-latin-700-normal.woff'));
GlobalFonts.registerFromPath(bold, 'KantorBold');
GlobalFonts.registerFromPath(regular, 'KantorRegular');
export const fileTypes = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf', png: 'image/png',
};
const ink = '222039', accent = '6040AF';
const clean = (s) => String(s ?? '').toWellFormed().replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '');
const date = (run) => new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'Asia/Jakarta' }).format(new Date(run.finishedAt));
const title = (run) => 'Laporan ' + (run.agent === 'manager' ? 'Manager AI' : run.agent[0].toUpperCase() + run.agent.slice(1));
function sections(r) {
  return [
    ['Ringkasan', [r.ringkasan]],
    ['Bukti terbatas', r.kecukupan?.status === 'terbatas' ? r.kecukupan.kekurangan : []],
    ['Hasil tugas', r.temuan.map((t, i) => `${i + 1}. ${t.jenisBukti ? '(' + t.jenisBukti + ') ' : ''}${t.uraian} ${t.sumber.map((n) => '[' + (n + 1) + ']').join(' ')}`.trim())],
    ['Langkah berikutnya', r.rekomendasi], ['Menunggu keputusan', r.menunggu], ['Mendesak', r.mendesak],
    ['Sumber', r.sumber.map((s, i) => `[${i + 1}] ${s.judul}\n${s.url}`)],
  ].filter(([, rows]) => rows?.length);
}

async function word(run) {
  const children = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: title(run), color: ink, size: 48, bold: true })] }),
    new Paragraph({ text: date(run), spacing: { after: 220 } }),
  ];
  for (const [name, rows] of sections(run.report)) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, keepNext: true, spacing: { before: 220, after: 100 },
      children: [new TextRun({ text: name, bold: true, size: 28, color: accent })] }));
    for (const row of rows) children.push(new Paragraph({ spacing: { after: 135, line: 310 },
      children: clean(row).split(/\r?\n/).map((text, i) => new TextRun({ text, break: i ? 1 : 0, color: ink, size: 22 })) }));
  }
  return Packer.toBuffer(new Document({ creator: 'Kantor AI', title: title(run), sections: [{ children }] }));
}

async function excel(run) {
  const workbook = new ExcelJS.Workbook();
  const sheet = (name, headers, widths, rows) => {
    const table = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    table.columns = widths.map((width) => ({ width }));
    table.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
    for (const [i, values] of [headers, ...rows].entries()) {
      // Nilai model selalu berupa string literal. Rumus hanya bisa dibuat lewat objek ExcelJS.
      const row = table.addRow(values.map((v) => typeof v === 'number' ? v : clean(v).slice(0, 32767)));
      row.height = i ? Math.min(408, Math.max(30, ...values.map((v, j) => clean(v).split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / (widths[j] * .85))), 0) * 16 + 8))) : 32;
      row.eachCell((cell) => {
        cell.font = { name: 'Calibri', size: 11, bold: !i, color: { argb: 'FF' + (i ? ink : 'FFFFFF') } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + (i ? i % 2 ? 'F2F0FA' : 'FFFFFF' : accent) } };
        cell.alignment = { wrapText: true, vertical: 'middle', indent: 1 };
      });
    }
  };
  const r = run.report;
  sheet('Ringkasan', ['Bagian', title(run) + ' · ' + date(run)], [28, 96],
    sections(r).filter(([name]) => !['Sumber', 'Hasil tugas'].includes(name)).flatMap(([name, lines]) => lines.map((line) => [name, line])));
  sheet('Hasil', ['No.', 'Jenis bukti', 'Uraian', 'No. sumber'], [9, 20, 98, 18],
    r.temuan.map((t, i) => [i + 1, t.jenisBukti ?? r.jenis, t.uraian, t.sumber.map((n) => n + 1).join(', ')]));
  sheet('Sumber', ['No.', 'Judul', 'Tautan', 'Bahan'], [9, 50, 78, 22],
    r.sumber.map((s, i) => [i + 1, s.judul, s.url, s.bahan]));
  if (r.angka?.length) sheet('Metrik', ['Indikator', 'Nilai'], [40, 30], r.angka.map((m) => [m.label, m.nilai]));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function pdf(run) {
  const doc = new PDFDocument({ size: 'A4', margin: 52, info: { Title: title(run) } });
  const parts = [];
  const result = new Promise((resolve, reject) => {
    doc.on('data', (chunk) => parts.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(parts)));
    doc.on('error', reject);
  });
  doc.registerFont('Body', regular).registerFont('Heading', bold);
  doc.font('Heading').fontSize(25).fillColor('#' + ink).text(title(run));
  doc.font('Body').fontSize(10).fillColor('#' + accent).text(date(run)).moveDown(1.1);
  for (const [name, rows] of sections(run.report)) {
    if (doc.y > doc.page.height - 130) doc.addPage();
    doc.font('Heading').fontSize(15).fillColor('#' + accent).text(name).moveDown(.4);
    doc.font('Body').fontSize(10.5).fillColor('#' + ink);
    for (const row of rows) doc.text(clean(row), { lineGap: 3 }).moveDown(.65);
  }
  doc.end();
  return result;
}

function graphic(run) {
  const c = createCanvas(1080, 1350);
  const ctx = c.getContext('2d');
  const r = run.report;
  ctx.fillStyle = '#F7F5FF'; ctx.fillRect(0, 0, 1080, 1350);
  ctx.fillStyle = '#' + ink; ctx.fillRect(0, 0, 1080, 280);
  for (let i = 0; i < 6; i++) {
    ctx.strokeStyle = i % 2 ? '#C0A6FF' : '#72DCCD'; ctx.lineWidth = 9;
    ctx.beginPath(); ctx.arc(1000, -16, 78 + i * 34, 0, Math.PI); ctx.stroke();
  }
  const text = (value, x, y, font, color, maxWidth, maxLines, step) => {
    ctx.font = font; ctx.fillStyle = color; ctx.textBaseline = 'top';
    const lines = [''];
    for (const word of clean(value).trim().split(/\s+/)) {
      const next = (lines.at(-1) + ' ' + word).trim();
      if (ctx.measureText(next).width <= maxWidth) lines[lines.length - 1] = next;
      else {
        if (lines.at(-1)) lines.push('');
        for (const ch of word) {
          if (ctx.measureText(lines.at(-1) + ch).width > maxWidth) lines.push('');
          lines[lines.length - 1] += ch;
        }
      }
      if (lines.length > maxLines) break;
    }
    if (lines.length > maxLines) lines[maxLines - 1] = lines[maxLines - 1].slice(0, -2) + '…';
    lines.slice(0, maxLines).forEach((line, i) => ctx.fillText(line, x, y + i * step, maxWidth));
    return Math.min(lines.length, maxLines);
  };
  text(date(run), 72, 60, '32px KantorRegular', '#B2E9DC', 680, 1, 42);
  text(title(run), 72, 126, '64px KantorBold', '#FFFFFF', 940, 1, 75);
  const summaryLines = text(r.ringkasan, 72, 346, '46px KantorBold', '#' + ink, 936, 6, 62);
  const rows = r.temuan.length ? r.temuan.map((t) => t.uraian) : r.rekomendasi;
  const start = 420 + summaryLines * 58;
  const stride = Math.floor((1225 - start) / Math.min(rows.length || 1, 3));
  rows.slice(0, 3).forEach((line, i) => {
    const y = start + stride * i;
    ctx.fillStyle = '#D5CCEE'; ctx.fillRect(72, y - 25, 936, 2);
    text('0' + (i + 1), 72, y, '35px KantorBold', '#' + accent, 88, 1, 50);
    text(line, 170, y, '31px KantorRegular', '#' + ink, 835, Math.floor((stride - 24) / 42), 42);
  });
  ctx.fillStyle = '#D5CCEE'; ctx.fillRect(72, 1235, 936, 3);
  text(r.kecukupan?.status === 'terbatas' ? 'Bukti terbatas' : !r.sumber.length ? 'Draf' : r.sumber.length + ' sumber',
    72, 1260, '28px KantorBold', '#' + accent, 935, 1, 40);
  return c.encode('png');
}

export async function exportReport(run, format) {
  const generate = { docx: word, xlsx: excel, pdf, png: graphic };
  if (!Object.hasOwn(generate, format) || !run.report || run.status !== 'completed') throw new Error('Laporan tidak tersedia.');
  return generate[format](run);
}
