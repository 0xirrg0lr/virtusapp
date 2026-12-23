// The CM report as a PDF, laid out like the editor's print view (src/report/cm-report.html):
// cover, document control + table of contents, then one chapter (BAB) per page, with the running
// header and "Halaman X dari Y" footer on every page after the cover.
import { CM_CHOICES, type CmReportData, type CmRow } from "@/shared/cmReport";
import { parseRich } from "@/shared/richText";
import { buildPdf, type PdfInfo } from "./document";
import { textWidth } from "./fonts";
import { decodeImage, parseDataUrl, type PdfImage } from "./images";
import { drawTable, gapItem, Layout, rgb, styleFont, textItems, wrap, type CellItem, type RGB, type Run, type TableCell } from "./layout";

const C = {
  navy: rgb("#0F2C59"),
  blue: rgb("#1D5D9B"),
  ink: rgb("#222222"),
  muted: rgb("#555555"),
  line: rgb("#C9D3E0"),
  fill1: rgb("#F7FAFD"),
  fill2: rgb("#F0F5FA"),
  white: rgb("#FFFFFF"),
  dots: rgb("#9AA7B8"),
};

const A4 = { width: 595.28, height: 841.89 };
const MARGIN = 0.85 * 72;
const BODY = 9.5;
const BODY_LH = 13.6;
const CELL = 8.5;
const CELL_LH = 11.9;
const PAD_X = 5.5;
const PAD_Y = 4.5;
const HEADER_LINE = "CORRECTIVE MAINTENANCE REPORT  |  IT INFRASTRUCTURE & SYSTEM SOLUTION";

const DAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const pad2 = (n: number) => String(n).padStart(2, "0");

/** "2026-12-01" → "01/12/2026", or the long cover form "Selasa, 01 Desember 2026". */
export function reportDate(v: string | undefined, long = false): string {
  if (!v || !/^\d{4}-\d{2}-\d{2}/.test(v)) return "";
  const [y, m, d] = v.slice(0, 10).split("-").map(Number);
  if (long) return `${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${pad2(d)} ${MONTHS[m - 1]} ${y}`;
  return `${pad2(d)}/${pad2(m)}/${y}`;
}
const reportDateTime = (v: string | undefined) => (v && v.length >= 16 ? `${reportDate(v)} ${v.slice(11, 16)}` : reportDate(v));

/** Headings listed in the table of contents, in order. */
const TOC_KEYS: Array<[string, 1 | 2]> = [
  ["h_bab1", 1], ["h_1_1", 2], ["h_1_2", 2],
  ["h_bab2", 1], ["h_2_1", 2], ["h_2_2", 2],
  ["h_bab3", 1], ["h_3_1", 2], ["h_3_2", 2],
  ["h_bab4", 1], ["h_4_1", 2], ["h_4_2", 2],
  ["h_bab5", 1], ["h_bab6", 1], ["h_bab7", 1],
];

/** Decoded pictures, shared by both layout passes. */
class Pictures {
  readonly used = new Map<string, PdfImage>();
  private byUrl = new Map<string, { key: string; img: PdfImage } | null>();

  get(url: string | undefined): { key: string; img: PdfImage } | null {
    if (!url) return null;
    if (!this.byUrl.has(url)) {
      let entry: { key: string; img: PdfImage } | null = null;
      try {
        const parsed = parseDataUrl(url);
        if (parsed) entry = { key: `Im${this.byUrl.size + 1}`, img: decodeImage(parsed.bytes) };
      } catch {
        entry = null;
      }
      this.byUrl.set(url, entry);
      if (entry) this.used.set(entry.key, entry.img);
    }
    return this.byUrl.get(url) ?? null;
  }
}

/** Fit a picture inside a box, keeping its proportions. */
function fit(img: PdfImage, maxW: number, maxH: number, allowUpscale = false): { w: number; h: number } {
  const raw = Math.min(maxW / img.width, maxH / img.height);
  const scale = allowUpscale ? raw : Math.min(raw, 1.5);
  return { w: img.width * scale, h: img.height * scale };
}

class Renderer {
  readonly layout = new Layout({ width: A4.width, height: A4.height, margin: MARGIN });
  readonly headingPages = new Map<string, number>();
  private readonly binds: Record<string, string>;

  constructor(
    private readonly data: CmReportData,
    private readonly pictures: Pictures,
    private readonly tocPages: Map<string, number> | null
  ) {
    this.binds = { vendor: this.f("vendor"), product: this.f("product"), customer: this.f("customer") };
  }

  private f(key: string): string {
    return (this.data.fields?.[key] ?? "").replace(/\r/g, "");
  }
  private rows(table: keyof CmReportData["tables"]): CmRow[] {
    return this.data.tables?.[table] ?? [];
  }
  private get W() {
    return this.layout.contentWidth;
  }

  // ---- building blocks ---------------------------------------------------------------

  private plain(text: string, size: number, lh: number, width: number, color: RGB, font: Run["font"] = "R", align: "left" | "center" | "right" = "left") {
    return textItems(wrap([{ text, font }], width, size), size, lh, color, align);
  }

  /** Rich text (paragraphs and bullet lists) as stacked items. */
  private rich(html: string, width: number, size: number, lh: number, color: RGB, paraGap: number): CellItem[] {
    const blocks = parseRich(html, this.binds);
    const items: CellItem[] = [];
    blocks.forEach((b, i) => {
      const indent = b.kind === "li" ? 16.5 * b.depth : 0;
      const runs: Run[] = b.runs.map((r) => ({ text: r.text, font: styleFont(r.bold, r.italic), underline: r.underline }));
      const lines = wrap(runs, width - indent, size);
      lines.forEach((line, j) =>
        items.push({
          height: lh,
          draw: (L, x, y) => {
            if (j === 0 && b.bullet) {
              const bw = textWidth(b.bullet, "R", size);
              L.text(x + indent - bw - (b.bullet.length > 1 ? 4 : 6), y + (lh - size) / 2 + size * 0.8, b.bullet, "R", size, color);
            }
            L.drawLine(line, x + indent, y, size, lh, color);
          },
        })
      );
      const next = blocks[i + 1];
      if (next) items.push(gapItem(b.kind === "li" && next.kind === "li" ? 2.25 : b.kind === "li" ? paraGap + 3 : paraGap));
    });
    return items;
  }

  /** Lay items out down the page (page breaks between items). */
  private flow(items: CellItem[], x = this.layout.left, width = this.W): void {
    for (const item of items) {
      this.layout.ensure(item.height);
      item.draw(this.layout, x, this.layout.y, width);
      this.layout.y += item.height;
    }
  }

  /** Check boxes on one or more lines: "☐ Critical (P1)  ☑ High (P2) ...". */
  private choice(group: string, value: string, width: number, align: "left" | "center" = "left"): CellItem[] {
    const options = CM_CHOICES[group] ?? [];
    const box = CELL * 0.85;
    const gap = 10;
    const entries = options.map((o) => ({ ...o, w: box + 3 + textWidth(o.label, "R", CELL) }));
    const lines: (typeof entries)[] = [[]];
    let used = 0;
    for (const e of entries) {
      const line = lines[lines.length - 1];
      if (line.length && used + gap + e.w > width) {
        lines.push([e]);
        used = e.w;
      } else {
        used += (line.length ? gap : 0) + e.w;
        line.push(e);
      }
    }
    return lines.map((line) => ({
      height: CELL_LH,
      draw: (L, x, y, innerWidth) => {
        const total = line.reduce((s, e, i) => s + e.w + (i ? gap : 0), 0);
        let cx = align === "center" ? x + (innerWidth - total) / 2 : x;
        const top = y + (CELL_LH - box) / 2;
        for (const e of line) {
          const on = e.value === value;
          L.strokeRect(cx, top, box, box, on ? C.blue : C.muted, 0.6);
          if (on) L.path([[cx + box * 0.2, top + box * 0.52], [cx + box * 0.42, top + box * 0.76], [cx + box * 0.82, top + box * 0.24]], C.blue, 1.1);
          L.text(cx + box + 3, y + (CELL_LH - CELL) / 2 + CELL * 0.8, e.label, on ? "B" : "R", CELL, on ? C.blue : C.ink);
          cx += e.w + gap;
        }
      },
    }));
  }

  /** A picture inside a box of maxW × maxH (empty slot → blank space of the box height). */
  private picture(
    url: string | undefined,
    maxW: number,
    maxH: number,
    align: "left" | "center" | "right",
    reserve: boolean,
    allowUpscale = false
  ): CellItem[] {
    const pic = this.pictures.get(url);
    if (!pic) {
      if (url) return this.plain("(gambar tidak dapat ditampilkan)", CELL, CELL_LH, maxW, C.muted, "I", align === "right" ? "right" : align);
      return reserve ? [gapItem(maxH)] : [];
    }
    const { w, h } = fit(pic.img, maxW, maxH, allowUpscale);
    const height = reserve ? maxH : h;
    return [
      {
        height,
        draw: (L, x, y, innerWidth) => {
          const left = align === "center" ? x + (innerWidth - w) / 2 : align === "right" ? x + innerWidth - w : x;
          L.image(pic.key, left, y + (height - h) / 2, w, h);
        },
      },
    ];
  }

  private kvTable(rows: Array<[string, CellItem[]]>): void {
    const kw = this.W * 0.38;
    const vw = this.W - kw;
    drawTable(this.layout, {
      widths: [kw, vw],
      rows: rows.map(([label, value]) => [
        { items: this.plain(label, CELL, CELL_LH, kw - 2 * PAD_X, C.navy, "B"), fill: C.fill2 },
        { items: value, fill: C.white },
      ]),
      rowLine: C.line,
      padX: PAD_X,
      padY: PAD_Y,
    });
    this.layout.y += 9;
  }

  private kvText(text: string, bold = false): CellItem[] {
    return this.plain(text, CELL, CELL_LH, this.W * 0.62 - 2 * PAD_X, C.ink, bold ? "B" : "R");
  }

  /** A data table with a navy header and zebra rows. */
  private grid(columns: Array<{ label: string; frac?: number; align?: "left" | "center" }>, rows: Array<Array<(width: number) => CellItem[]>>): void {
    const fixed = columns.reduce((s, c) => s + (c.frac ?? 0), 0);
    const flexible = columns.filter((c) => c.frac === undefined).length;
    const widths = columns.map((c) => this.W * (c.frac ?? (1 - fixed) / flexible));
    drawTable(this.layout, {
      widths,
      header: columns.map((c, i) => ({ items: this.plain(c.label, CELL, CELL_LH, widths[i] - 2 * PAD_X, C.white, "B", c.align ?? "left") })),
      headerFill: C.navy,
      rows: rows.map((row) => row.map((cell, i) => ({ items: cell(widths[i] - 2 * PAD_X) }) as TableCell)),
      stripe: C.fill1,
      rowLine: C.line,
      padX: PAD_X,
      padY: PAD_Y,
    });
    this.layout.y += 9;
  }

  private cellText(text: string, opts: { align?: "left" | "center"; bold?: boolean; color?: RGB } = {}) {
    return (width: number) => this.plain(text, CELL, CELL_LH, width, opts.color ?? C.ink, opts.bold ? "B" : "R", opts.align ?? "left");
  }

  private heading(key: string, level: 1 | 2): void {
    const L = this.layout;
    const text = level === 1 ? this.f(key).toUpperCase() : this.f(key);
    const size = level === 1 ? 12 : 10.5;
    const lh = size * 1.3;
    const lines = wrap([{ text, font: "B" }], this.W, size);
    const height = lines.length * lh + (level === 1 ? 12 : 6);
    const atTop = L.y <= L.top + 0.5;
    // Keep the heading with what follows it.
    if (L.ensure(height + (atTop ? 0 : level === 1 ? 16.5 : 12) + 45) === false && !atTop) L.y += level === 1 ? 16.5 : 12;
    this.headingPages.set(key, L.pageNumber);
    for (const line of lines) {
      L.drawLine(line, L.left, L.y, size, lh, level === 1 ? C.navy : C.blue);
      L.y += lh;
    }
    if (level === 1) {
      L.y += 3;
      L.line(L.left, L.y, L.right, L.y, C.blue, 1.1);
      L.y += 8.5;
    } else L.y += 6;
  }

  // ---- pages -----------------------------------------------------------------------------

  private cover(): void {
    const L = this.layout;
    L.addPage();
    const top = L.y;
    const logoW = 2 * 72;
    const logoH = 0.8 * 72;
    const cust = this.picture(this.data.images?.logoCustomer, logoW, logoH, "center", true, true);
    cust.forEach((it) => it.draw(L, L.left, top, logoW));
    const vendor = this.picture(this.data.images?.logoVendor, logoW, logoH, "right", true, true);
    vendor.forEach((it) => it.draw(L, L.right - logoW, top, logoW));
    L.y = top + logoH + 13.5;
    L.line(L.left, L.y, L.right, L.y, C.blue, 1.5);
    L.y += 1.5 + 42;

    this.flow(this.plain(this.f("docType"), 9, 12.5, this.W, C.blue, "B"));
    L.y += 7.5;
    this.flow(this.plain(this.f("title"), 21, 26.25, this.W, C.navy, "B"));
    this.flow(this.plain(this.f("product"), 21, 26.25, this.W, C.navy, "B"));
    L.y += 9;
    this.flow(this.plain(this.f("subtitle"), 10.5, 15, this.W, C.muted));
    L.y += 22.5;

    const exec = `${reportDate(this.f("execDate"), true)}  |  ${this.f("execStart")} – ${this.f("execEnd")} WIB`;
    this.kvTable([
      ["End User / Customer", this.kvText(this.f("customer"), true)],
      ["Divisi / Unit Kerja", this.kvText(this.f("division"))],
      ["Solusi / Produk", this.kvText(this.f("product"))],
      ["Nomor Tiket / Referensi CM", this.kvText(this.f("ticket"), true)],
      ["Tanggal & Waktu Pelaksanaan", this.kvText(exec)],
      ["Pelaksana Teknis", this.kvText(this.f("executor"))],
    ]);

    // "Disusun oleh …" sits at the bottom of the cover.
    const note = wrap([{ text: `Disusun oleh ${this.f("vendor")}  •  Dokumen Teknis Resmi (Confidential)`, font: "R" }], this.W, 8);
    const lh = 11.5;
    const blockTop = L.bottom - note.length * lh - 5;
    if (L.y > blockTop) L.addPage();
    let y = Math.max(L.y, blockTop);
    for (const line of note) {
      L.drawLine(line, L.left, y, 8, lh, C.muted);
      y += lh;
    }
    L.line(L.left, y + 4.5, L.right, y + 4.5, C.navy, 0.75);
  }

  private controlPage(): void {
    const L = this.layout;
    L.addPage();
    this.staticHeading("Kontrol Dokumen & Riwayat Revisi");
    this.grid(
      [{ label: "Versi", frac: 0.12 }, { label: "Tanggal", frac: 0.16 }, { label: "Penulis / Engineer", frac: 0.22 }, { label: "Jabatan", frac: 0.2 }, { label: "Keterangan Perubahan" }],
      this.rows("revisions").map((r) => [
        this.cellText(r.version ?? ""),
        this.cellText(reportDate(r.date)),
        this.cellText(r.author ?? ""),
        this.cellText(r.role ?? ""),
        this.cellText(r.notes ?? ""),
      ])
    );
    this.staticHeading("Daftar Isi");
    this.toc();
  }

  private staticHeading(text: string): void {
    const L = this.layout;
    if (L.y > L.top + 0.5) L.y += 16.5;
    L.ensure(60);
    L.drawLine(wrap([{ text: text.toUpperCase(), font: "B" }], this.W, 12)[0], L.left, L.y, 12, 15.6, C.navy);
    L.y += 15.6 + 3;
    L.line(L.left, L.y, L.right, L.y, C.blue, 1.1);
    L.y += 8.5;
  }

  private toc(): void {
    const L = this.layout;
    const size = 8.5;
    const lh = 15;
    for (const [key, level] of TOC_KEYS) {
      const raw = this.f(key).trim().replace(/\s+/g, " ");
      if (!raw) continue;
      const m = level === 1 ? /^(BAB\s+\d+\.?)\s*(.*)$/i.exec(raw) : /^(\d+(?:\.\d+)*)\s+(.*)$/.exec(raw);
      const num = m ? (level === 1 ? m[1].toUpperCase() : m[1]) : "";
      let title = m ? m[2] : raw;
      if (level === 1) title = title.toUpperCase();
      const page = this.tocPages?.get(key);
      const pageText = page ? String(page) : "";
      const font = level === 1 ? "B" : "R";
      if (level === 1) L.y += 6;
      L.ensure(lh);
      const baseline = L.y + (lh - size) / 2 + size * 0.8;
      const numX = level === 1 ? L.left : L.left + 33;
      const titleX = level === 1 ? L.left + 33 : numX + 19.5;
      L.text(numX, baseline, num, font, size, level === 1 ? C.blue : C.muted);
      const pageW = textWidth(pageText, font, size);
      const maxTitle = L.right - 12 - 14 - titleX;
      let shown = title;
      while (shown.length > 3 && textWidth(shown, font, size) > maxTitle) shown = shown.slice(0, -2);
      if (shown !== title) shown = `${shown.trimEnd()}…`;
      L.text(titleX, baseline, shown, font, size, level === 1 ? C.navy : C.ink);
      const dotsFrom = titleX + textWidth(shown, font, size) + 4;
      const dotsTo = L.right - Math.max(pageW, 12) - 4;
      if (dotsTo > dotsFrom) L.line(dotsFrom, baseline, dotsTo, baseline, C.dots, 0.6, "0.6 1.8");
      L.text(L.right - pageW, baseline, pageText, font, size, level === 1 ? C.navy : C.ink);
      L.y += lh;
    }
  }

  private bab1(): void {
    const L = this.layout;
    L.addPage();
    this.heading("h_bab1", 1);
    this.flow(this.rich(this.f("introBab1"), this.W, BODY, BODY_LH, C.ink, 6));
    L.y += 6;
    this.heading("h_1_1", 2);
    const vw = this.W * 0.62 - 2 * PAD_X;
    const date = `Tanggal: ${reportDate(this.f("execDate"))} (${this.f("execStart")} – ${this.f("execEnd")} WIB)`;
    this.kvTable([
      ["Kategori Severity / Prioritas", this.choice("severity", this.f("severity"), vw)],
      ["Metode & Waktu Pelaksanaan", [...this.choice("method", this.f("method"), vw), ...this.kvText(date)]],
      ["Komponen / Modul Terdampak", this.kvText(this.f("components"))],
      ["Versi Produk / Software", this.kvText(this.f("versions"))],
      ["Sistem Operasi & Environment", this.kvText(this.f("environment"))],
      ["Unit Kerja / Tim Terkait", this.kvText(this.f("team"))],
    ]);
    this.heading("h_1_2", 2);
    this.grid(
      [{ label: "No", frac: 0.08, align: "center" }, { label: "Hostname / Nama Instance", frac: 0.25 }, { label: "IP Address / Port", frac: 0.22 }, { label: "Peran / Modul", frac: 0.22 }, { label: "Status Akhir", align: "center" }],
      this.rows("servers").map((r, i) => [
        this.cellText(String(i + 1), { align: "center" }),
        this.cellText(r.host ?? ""),
        this.cellText(r.ip ?? ""),
        this.cellText(r.role ?? ""),
        this.cellText(r.status ?? "", { align: "center", bold: true, color: C.blue }),
      ])
    );
  }

  private bab2(): void {
    const L = this.layout;
    L.addPage();
    this.heading("h_bab2", 1);
    this.heading("h_2_1", 2);
    this.grid(
      [{ label: "Tanggal & Waktu (WIB)", frac: 0.24 }, { label: "Pihak Terkait", frac: 0.24 }, { label: "Aktivitas / Kejadian" }],
      this.rows("timeline").map((r) => [this.cellText(reportDateTime(r.time)), this.cellText(r.party ?? ""), this.cellText(r.activity ?? "")])
    );
    this.heading("h_2_2", 2);
    this.box("Ringkasan Kondisi Awal & Dampak Operasional:", this.rich(this.f("problem"), this.W - 15, CELL, CELL_LH, C.ink, 1.5));
  }

  /** Framed box with a label bar. */
  private box(label: string, content: CellItem[]): void {
    drawTable(this.layout, {
      widths: [this.W],
      header: [{ items: this.plain(label, CELL, CELL_LH, this.W - 15, C.navy, "B") }],
      headerFill: C.fill2,
      rows: [[{ items: [gapItem(1.5), ...content, gapItem(1.5)] }]],
      frame: C.line,
      padX: 7.5,
      padY: 4.5,
    });
    this.layout.y += 9;
  }

  private bab3(): void {
    const L = this.layout;
    L.addPage();
    this.heading("h_bab3", 1);
    this.heading("h_3_1", 2);
    this.flow(this.plain(this.f("findingsIntro"), BODY, BODY_LH, this.W, C.ink));
    L.y += 4;
    this.flow(this.rich(this.f("findings"), this.W, BODY, BODY_LH, C.ink, 6));
    L.y += 8;
    this.heading("h_3_2", 2);
    const width = this.W - 2.25 - 18;
    const runs: Run[] = [
      { text: "Kesimpulan Root Cause: ", font: "B", color: C.navy },
      { text: this.f("rootCause"), font: "R" },
    ];
    drawTable(L, {
      widths: [this.W],
      rows: [[{ items: textItems(wrap(runs, width, 9), 9, 12.8, C.ink), fill: C.fill1 }]],
      leftBar: { color: C.blue, width: 2.25 },
      padX: 11.25,
      padY: 6,
    });
    L.y += 9;
  }

  private bab4(): void {
    const L = this.layout;
    L.addPage();
    this.heading("h_bab4", 1);
    this.heading("h_4_1", 2);
    this.grid(
      [{ label: "No", frac: 0.08, align: "center" }, { label: "Komponen / Target", frac: 0.24 }, { label: "Detail Tindakan Pelaksanaan (Corrective Action)" }, { label: "Status", frac: 0.14, align: "center" }],
      this.rows("actions").map((r, i) => [
        this.cellText(String(i + 1), { align: "center" }),
        this.cellText(r.target ?? ""),
        this.cellText(r.detail ?? ""),
        this.cellText(r.status ?? "", { align: "center", bold: true, color: C.blue }),
      ])
    );
    this.heading("h_4_2", 2);
    this.grid(
      [{ label: "No", frac: 0.08, align: "center" }, { label: "Parameter Pengujian", frac: 0.26 }, { label: "Hasil yang Diharapkan (Expected Result)" }, { label: "Hasil Aktual", frac: 0.2, align: "center" }],
      this.rows("postcheck").map((r, i) => [
        this.cellText(String(i + 1), { align: "center" }),
        this.cellText(r.param ?? ""),
        this.cellText(r.expected ?? ""),
        (width: number) => this.choice("result", r.result ?? "", width, "center"),
      ])
    );
  }

  private bab5(): void {
    const L = this.layout;
    L.addPage();
    this.heading("h_bab5", 1);
    this.flow(this.plain(this.f("shotsIntro"), BODY, BODY_LH, this.W, C.ink));
    L.y += 6;
    for (const shot of this.rows("shots")) {
      const caption = wrap([{ text: shot.caption ?? "", font: "B" }], this.W - 12, CELL);
      const captionH = caption.length * CELL_LH + 7.5;
      const pic = this.pictures.get(shot.image);
      const capacity = L.bottom - L.top - captionH - 9 - 10.5;
      const size = pic ? fit(pic.img, this.W, Math.min(5 * 72, capacity)) : { w: 0, h: 80 };
      const total = 4.5 + size.h + 4.5 + captionH;
      L.ensure(total);
      const top = L.y;
      L.line(L.left, top, L.right, top, C.line, 0.6);
      if (pic) L.image(pic.key, L.left + (this.W - size.w) / 2, top + 4.5, size.w, size.h);
      else {
        L.fillRect(L.left, top, this.W, size.h + 9, C.fill1);
        this.layout.text(L.left + 6, top + size.h / 2 + 6, "(gambar tidak dapat ditampilkan)", "I", CELL, C.muted);
      }
      L.y = top + 4.5 + size.h + 4.5;
      L.line(L.left, L.y, L.right, L.y, C.line, 0.6);
      L.fillRect(L.left, L.y, this.W, captionH, C.fill2);
      let y = L.y + 3.75;
      for (const line of caption) {
        L.drawLine(line, L.left + 6, y, CELL, CELL_LH, C.navy, "center", this.W - 12);
        y += CELL_LH;
      }
      L.y += captionH;
      L.line(L.left, L.y, L.right, L.y, C.line, 0.6);
      L.y += 10.5;
    }
  }

  private bab6(): void {
    const L = this.layout;
    L.addPage();
    this.heading("h_bab6", 1);
    this.flow(this.rich(this.f("recsIntro"), this.W, BODY, BODY_LH, C.ink, 6));
    L.y += 4;
    this.flow(this.rich(this.f("recommendations"), this.W, BODY, BODY_LH, C.ink, 6));
  }

  private bab7(): void {
    const L = this.layout;
    L.addPage();
    this.heading("h_bab7", 1);
    this.flow(this.rich(this.f("signoffIntro"), this.W, BODY, BODY_LH, C.ink, 6));
    L.y += 10;
    const half = this.W / 2;
    const inner = half - 2 * PAD_X;
    const signature = (url: string | undefined): CellItem[] => [
      gapItem(6),
      ...this.picture(url, inner * 0.8, 0.9 * 72, "center", true),
      ...this.plain("( _______________________________________ )", CELL, CELL_LH, inner, C.ink, "R", "center"),
    ];
    const meta = (name: string, role: string) => [
      ...this.plain(`Nama: ${name}`, CELL, CELL_LH, inner, C.navy, "B"),
      ...this.plain(`Jabatan: ${role}`, CELL, CELL_LH, inner, C.navy, "B"),
    ];
    const date = (v: string) => this.plain(`Tanggal: ${reportDate(v)}`, CELL, CELL_LH, inner, C.blue);
    drawTable(L, {
      widths: [half, half],
      header: [
        { items: this.plain(`Disusun & Dilaksanakan Oleh,\n${this.f("vendor")}`, CELL, CELL_LH, inner, C.white, "B", "center") },
        { items: this.plain(`Diperiksa & Disetujui Oleh,\n${this.f("approverOrg")}`, CELL, CELL_LH, inner, C.white, "B", "center") },
      ],
      headerFill: C.navy,
      rows: [
        [{ items: signature(this.data.images?.signatureVendor) }, { items: signature(this.data.images?.signatureCustomer) }],
        [{ items: meta(this.f("vendorSignName"), this.f("vendorSignRole")) }, { items: meta(this.f("custSignName"), this.f("custSignRole")) }],
        [{ items: date(this.f("vendorSignDate")) }, { items: date(this.f("custSignDate")) }],
      ],
      rowLine: C.line,
      padX: PAD_X,
      padY: PAD_Y,
    });
  }

  /** Running header and footer on every page after the cover. */
  private chrome(): void {
    const L = this.layout;
    const customer = this.f("customer");
    const vendor = this.f("vendor");
    const total = L.pages.length;
    L.pages.forEach((page, i) => {
      if (i === 0) return;
      const size = 7.5;
      const line2 = `${customer}  •  ${vendor}`;
      L.text(L.right - textWidth(HEADER_LINE, "R", size), MARGIN - 21, HEADER_LINE, "R", size, C.muted, page);
      L.text(L.right - textWidth(line2, "R", size), MARGIN - 11.5, line2, "R", size, C.muted, page);
      const prefix = `CONFIDENTIAL — ${customer} & ${vendor}   |   Halaman `;
      const n = String(i + 1);
      const of = " dari ";
      const t = String(total);
      const widths = [textWidth(prefix, "R", size), textWidth(n, "B", size), textWidth(of, "R", size), textWidth(t, "B", size)];
      let x = L.right - widths.reduce((a, b) => a + b, 0);
      const baseline = A4.height - MARGIN + 18;
      L.text(x, baseline, prefix, "R", size, C.muted, page);
      x += widths[0];
      L.text(x, baseline, n, "B", size, C.navy, page);
      x += widths[1];
      L.text(x, baseline, of, "R", size, C.muted, page);
      x += widths[2];
      L.text(x, baseline, t, "B", size, C.navy, page);
    });
  }

  render(): this {
    this.cover();
    this.controlPage();
    this.bab1();
    this.bab2();
    this.bab3();
    this.bab4();
    this.bab5();
    this.bab6();
    this.bab7();
    this.chrome();
    return this;
  }
}

/** The report as PDF bytes. Pictures that can't be read print as a short note instead. */
export function renderCmReportPdf(data: CmReportData, info: PdfInfo): { pdf: Buffer; pages: number } {
  const pictures = new Pictures();
  // First pass finds the page of every heading; the second prints them in the table of contents.
  const first = new Renderer(data, pictures, null).render();
  const final = new Renderer(data, pictures, first.headingPages).render();
  return { pdf: buildPdf(final.layout.pages, pictures.used, A4, info), pages: final.layout.pages.length };
}
