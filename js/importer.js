// Reading bank statement files on the device: CSV, and Excel (.xlsx) without any outside library.
// Everything stays in the browser; nothing is uploaded.

// ---------- CSV ----------
export function parseCSV(text) {
  text = text.replace(/^﻿/, "");
  const first = text.split(/\r?\n/).slice(0, 10).join("\n");
  const delim = [",", ";", "\t", "|"].map(d => [d, (first.match(new RegExp(d === "|" ? "\\|" : d, "g")) || []).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.map(r => r.map(v => v.trim())).filter(r => r.some(v => v !== ""));
}

// ---------- XLSX (a zip of XML files) ----------
async function unzip(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf), files = {};
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("This doesn't look like an Excel (.xlsx) file.");
  let p = v.getUint32(eocd + 16, true);
  const n = v.getUint16(eocd + 10, true);
  for (let k = 0; k < n; k++) {
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen));
    files[name.replace(/\\/g, "/")] = { method, csize, off };
    p += 46 + nlen + xlen + clen;
  }
  const read = async name => {
    const f = files[name]; if (!f) return null;
    const start = f.off + 30 + v.getUint16(f.off + 26, true) + v.getUint16(f.off + 28, true);
    const data = u8.subarray(start, start + f.csize);
    if (f.method === 0) return new TextDecoder().decode(data);
    const out = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return await new Response(out).text();
  };
  return { names: Object.keys(files), read };
}
const xml = s => new DOMParser().parseFromString(s, "application/xml");
const colIndex = ref => { let n = 0; for (const ch of ref.replace(/\d+/g, "")) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

// Shared strings, date styles and the sheet list of a workbook.
async function openWorkbook(buf) {
  const z = await unzip(buf);
  const shared = [];
  const ss = await z.read("xl/sharedStrings.xml");
  if (ss) for (const si of xml(ss).getElementsByTagName("si")) shared.push([...si.getElementsByTagName("t")].map(t => t.textContent).join(""));
  // Dates: find which cell styles are date formats.
  const dateStyles = new Set();
  const st = await z.read("xl/styles.xml");
  if (st) {
    const d = xml(st), custom = {};
    for (const nf of d.getElementsByTagName("numFmt")) custom[nf.getAttribute("numFmtId")] = nf.getAttribute("formatCode") || "";
    const xfs = d.getElementsByTagName("cellXfs")[0];
    if (xfs) [...xfs.getElementsByTagName("xf")].forEach((xf, i) => {
      const id = +xf.getAttribute("numFmtId");
      if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (custom[id] && /[dy]/i.test(custom[id].replace(/\[[^\]]*\]|"[^"]*"/g, "")))) dateStyles.add(i);
    });
  }
  // Sheets in the workbook's order, with their file paths.
  const sheets = [];
  const wb = await z.read("xl/workbook.xml"), rels = await z.read("xl/_rels/workbook.xml.rels");
  if (wb && rels) {
    const rl = [...xml(rels).getElementsByTagName("Relationship")];
    for (const s of xml(wb).getElementsByTagName("sheet")) {
      const rid = s.getAttribute("r:id") || s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
      const rel = rl.find(r => r.getAttribute("Id") === rid);
      if (rel) { const t = rel.getAttribute("Target"); sheets.push({ name: s.getAttribute("name"), path: t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, "") }); }
    }
  }
  if (!sheets.length) sheets.push({ name: "Sheet1", path: "xl/worksheets/sheet1.xml" });
  // Rows of one sheet; each row array keeps column positions and carries its Excel row number as .r
  const rows = async path => {
    const sheet = await z.read(path);
    if (!sheet) throw new Error("Couldn't find a worksheet in this file.");
    const out = [];
    for (const r of xml(sheet).getElementsByTagName("row")) {
      const row = [];
      for (const c of r.getElementsByTagName("c")) {
        const i = colIndex(c.getAttribute("r") || "A1"), t = c.getAttribute("t"), s = +c.getAttribute("s");
        const vEl = c.getElementsByTagName("v")[0];
        let val = vEl ? vEl.textContent : "";
        if (t === "s") val = shared[+val] ?? "";
        else if (t === "inlineStr") val = [...c.getElementsByTagName("t")].map(x => x.textContent).join("");
        else if (t !== "str" && t !== "b" && t !== "e" && val !== "" && dateStyles.has(s)) val = serialToISO(+val);
        row[i] = String(val).trim();
      }
      for (let k = 0; k < row.length; k++) row[k] ??= "";
      row.r = +r.getAttribute("r") || out.length + 1;
      if (row.some(x => x !== "")) out.push(row);
    }
    return out;
  };
  return { sheets, rows };
}

// First sheet only (bank statements).
export async function parseXLSX(buf) {
  const w = await openWorkbook(buf);
  return w.rows(w.sheets[0].path);
}

// Named sheets of a workbook: { "Sheet name": rows }. Names are matched trimmed and case-insensitively.
export async function parseWorkbook(buf, wanted) {
  const w = await openWorkbook(buf), out = {}, key = s => String(s).trim().toLowerCase();
  for (const name of wanted) {
    const s = w.sheets.find(x => key(x.name) === key(name));
    out[name] = s ? await w.rows(s.path) : null;
  }
  return out;
}
export const serialToISO = n => { const d = new Date(Math.round((n - 25569) * 864e5)); return d.toISOString().slice(0, 10); };

export async function readStatement(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) return parseXLSX(await file.arrayBuffer());
  if (name.endsWith(".xls")) throw new Error("Old Excel files (.xls) can't be read. Open it in Excel and save it as .xlsx or CSV, then try again.");
  if (name.endsWith(".pdf")) throw new Error("PDF statements aren't supported yet. Download the statement as CSV or Excel if your bank offers it.");
  return parseCSV(await file.text());
}

// ---------- values ----------
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = n => String(n).padStart(2, "0");
// Turns a date as written in a statement into YYYY-MM-DD. dayFirst: 05/12/2026 = 5 December.
export function parseDate(s, dayFirst = true) {
  s = String(s || "").trim(); if (!s) return null;
  let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return valid(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[-/.\s]([A-Za-z]{3,9})[-/.\s,]*(\d{2,4})/))) return valid(year(m[3]), MON[m[2].toLowerCase().slice(0, 3)], +m[1]);
  if ((m = s.match(/^([A-Za-z]{3,9})[-/.\s](\d{1,2}),?[-/.\s](\d{2,4})/))) return valid(year(m[3]), MON[m[1].toLowerCase().slice(0, 3)], +m[2]);
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/))) return dayFirst ? valid(year(m[3]), +m[2], +m[1]) : valid(year(m[3]), +m[1], +m[2]);
  if (/^\d{5}(\.\d+)?$/.test(s)) return serialToISO(+s); // Excel date number
  return null;
}
const year = y => (y = +y) < 100 ? 2000 + y : y;
function valid(y, mo, d) {
  if (!y || !mo || !d || mo > 12 || d > 31) return null;
  const dt = new Date(y, mo - 1, d, 12);
  return dt.getMonth() === mo - 1 ? `${y}-${pad(mo)}-${pad(d)}` : null;
}
// "1,234.50", "(1,234.50)", "1234.50 DR", "AED -12" → number (negative for brackets, minus or DR).
export function parseAmount(s) {
  s = String(s ?? "").trim(); if (!s) return null;
  let neg = /^\(.*\)$/.test(s) || /-\s*[\d.,]/.test(s) || /[\d.,]\s*-$/.test(s) || /\bDR\b/i.test(s);
  const num = s.replace(/[^\d.,]/g, "");
  if (!num) return null;
  // 1.234,56 (comma decimals) vs 1,234.56
  let clean = /,\d{2}$/.test(num) && num.includes(".") && num.lastIndexOf(".") < num.lastIndexOf(",") ? num.replace(/\./g, "").replace(",", ".") : num.replace(/,/g, "");
  const v = parseFloat(clean);
  if (isNaN(v)) return null;
  if (/\bCR\b/i.test(s)) neg = false;
  return neg ? -v : v;
}

// Pick the header row: the first row in the top 30 with a date-like heading and at least 3 filled cells.
export function guessHeader(rows) {
  for (let i = 0; i < Math.min(30, rows.length); i++) {
    const r = rows[i].map(x => x.toLowerCase());
    if (r.filter(Boolean).length >= 3 && r.some(x => /date/.test(x)) && r.some(x => /amount|debit|credit|withdraw|deposit|description|details|narrat|particular/.test(x))) return i;
  }
  for (let i = 0; i < Math.min(30, rows.length); i++) if (rows[i].filter(Boolean).length >= 3) return i;
  return 0;
}
// Guess which columns hold what, from the header names.
export function guessColumns(header) {
  const h = header.map(x => String(x).toLowerCase());
  const find = re => h.findIndex(x => re.test(x));
  const debit = find(/debit|withdraw|money out|paid out|dr\b/), credit = find(/credit|deposit|money in|paid in|cr\b/);
  return {
    date: (() => { const t = find(/transaction date|trans\.? date|txn date/); return t >= 0 ? t : find(/date/); })(),
    desc: find(/description|details|narrat|particular|merchant|reference|remarks|transaction$/),
    amount: find(/^amount|amount \(|amount$|amount in/),
    debit, credit
  };
}
