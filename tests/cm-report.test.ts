// CM report: what must be filled in, rich text, PNG decoding and the generated PDF (no server needed).
import assert from "node:assert/strict";
import test from "node:test";
import { inflateSync } from "node:zlib";
import { CM_FIXED_FIELDS, cmChecklist, cmReportProblems, cmResolutionSummary, hasPlaceholder, isUnfilled } from "../src/shared/cmReport";
import { parseRich, richToPlain } from "../src/shared/richText";
import { LOGO_HEIGHT, LOGO_WIDTH } from "../src/shared/constants";
import { renderCmReportPdf, reportDate } from "../src/server/pdf/cmReportPdf";
import { decodeImage, parseDataUrl } from "../src/server/pdf/images";
import { encodePngRgba, normalizeLogoDataUrl } from "../src/server/pdf/logoNormalize";
import { encodeWinAnsi, textWidth } from "../src/server/pdf/fonts";
import { wrap } from "../src/server/pdf/layout";
import { makePng, sampleReport } from "./fixtures/cmReportSample";

test("a filled-in report has nothing left to fill", () => {
  assert.deepEqual(cmReportProblems(sampleReport()), []);
});

test("empty values, template hints and picture-less screenshots are reported", () => {
  const data = sampleReport();
  data.fields.components = "  ";
  data.fields.versions = "[Nama Produk vX.X.X  |  Komponen Pendukung vX.X.X]";
  data.fields.execEnd = "";
  data.fields.findings = "<li>Analisis Log &amp; Status Service: [Jelaskan hasil pemeriksaan error log, status daemon/service, atau parameter koneksi].</li>";
  data.fields.custSignDate = ""; // optional: the customer signs later
  data.tables.servers![1].ip = "[10.xxx.xxx.xxx : XXXX]";
  data.tables.shots![0].image = "";
  data.tables.actions = [];
  const problems = cmReportProblems(data);
  const keys = problems.map((p) => JSON.stringify(p.target));
  for (const key of ["components", "versions", "execEnd", "findings"]) {
    assert.ok(keys.includes(JSON.stringify({ kind: "field", key })), `${key} should be reported`);
  }
  assert.ok(keys.includes(JSON.stringify({ kind: "cell", table: "servers", row: 1, col: "ip" })));
  assert.ok(keys.includes(JSON.stringify({ kind: "cell", table: "shots", row: 0, col: "image" })));
  assert.ok(keys.includes(JSON.stringify({ kind: "table", table: "actions" })), "at least one corrective action");
  assert.ok(!keys.some((k) => k.includes("custSignDate")));
  assert.equal(problems.length, 7);
});

test("placeholder detection leaves real bracketed text alone", () => {
  assert.equal(hasPlaceholder("[Nama Perusahaan Customer]"), true);
  assert.equal(hasPlaceholder("Server [Hostname_01 /  Instance_01] down"), true, "whitespace differences still match");
  assert.equal(hasPlaceholder("[CM-VTI-2026-0001 / INC-CUST-XXXX]"), true, "XXXX mask");
  assert.equal(hasPlaceholder("[ERROR] connection refused at [2026-12-01 10:00]"), false);
  assert.equal(isUnfilled("2026-12-01", "date"), false);
  assert.equal(isUnfilled("01/12/2026", "date"), true);
  assert.equal(isUnfilled("09:30", "time"), false);
  assert.equal(isUnfilled("<p><br></p>", "rich"), true);
});

test("rich text: paragraphs, lists, styles, entities and shared fields", () => {
  const blocks = parseRich(
    '<p>Tim <span class="bind" data-bind="vendor" contenteditable="false"></span> &amp; <b>bold</b><i> italic</i></p>\n  <ul><li>One<br>two</li><li><u>Three</u></li></ul><ol><li>First</li></ol>',
    { vendor: "PT Virtus" }
  );
  assert.equal(blocks.length, 4);
  assert.equal(blocks[0].kind, "p");
  assert.deepEqual(
    blocks[0].runs.map((r) => [r.text, r.bold, r.italic]),
    [["Tim PT Virtus & ", false, false], ["bold", true, false], [" italic", false, true]]
  );
  assert.deepEqual([blocks[1].bullet, blocks[1].runs[0].text], ["•", "One\ntwo"]);
  assert.equal(blocks[2].runs[0].underline, true);
  assert.equal(blocks[3].bullet, "1.");
  assert.equal(richToPlain("<p>  </p><div><br></div>"), "");
});

test("text wrapping keeps lines within the width and splits very long words", () => {
  const text = "Pemeriksaan konfigurasi menunjukkan retensi log tidak aktif sejak upgrade terakhir sehingga partisi penuh";
  const lines = wrap([{ text, font: "R" }], 150, 9.5);
  assert.ok(lines.length > 2);
  for (const l of lines) assert.ok(l.width <= 150.01, `line too wide: ${l.width}`);
  assert.equal(lines.map((l) => l.segs.map((s) => s.text).join("")).join(" "), text);
  const long = wrap([{ text: "x".repeat(200), font: "B" }], 100, 10);
  assert.ok(long.length > 1 && long.every((l) => l.width <= 100.01));
  assert.equal(wrap([{ text: "a\nb", font: "R" }], 100, 10).length, 2, "newline breaks the line");
  assert.ok(Math.abs(textWidth("Hello", "R", 10) - 22.78) < 0.01, "Helvetica metrics");
  assert.deepEqual(encodeWinAnsi("–•€ é"), [0x96, 0x95, 0x80, 0x20, 0xe9]);
});

test("PNG pictures decode to the same pixels (all row filters, transparency)", () => {
  const png = makePng(7, 5, (x, y) => [x * 30, y * 50, (x + y) * 10, x === 0 ? 0 : 255]);
  const img = decodeImage(png);
  assert.equal(img.kind, "raw");
  if (img.kind !== "raw") return;
  assert.equal(img.width, 7);
  assert.equal(img.height, 5);
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 7; x++) {
      const p = y * 7 + x;
      assert.deepEqual([...img.pixels.subarray(p * 3, p * 3 + 3)], [x * 30, y * 50, (x + y) * 10], `pixel ${x},${y}`);
      assert.equal(img.alpha![p], x === 0 ? 0 : 255);
    }
  }
  const opaque = decodeImage(makePng(2, 2, () => [1, 2, 3, 255]));
  assert.equal(opaque.kind === "raw" && opaque.alpha, null, "no soft mask when fully opaque");
  assert.throws(() => decodeImage(Buffer.from("GIF89a")), /PNG and JPEG/);
});

/** Objects of a PDF, checking the cross-reference table points at each one. */
function readPdf(pdf: Buffer) {
  const s = pdf.toString("latin1");
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)?.[1]);
  assert.ok(s.startsWith("xref\n", start), "startxref points at the xref table");
  const lines = s.slice(start).split("\n");
  const count = Number(lines[1].split(" ")[1]);
  const offsets = lines.slice(3, 2 + count).map((l) => Number(l.slice(0, 10)));
  offsets.forEach((o, i) => assert.ok(s.startsWith(`${i + 1} 0 obj\n`, o), `object ${i + 1} at its xref offset`));
  // Text of all page content streams (Flate streams that are not pictures).
  const text: string[] = [];
  for (const o of offsets) {
    const head = s.indexOf("\n", o) + 1;
    const dictEnd = s.indexOf(" >>\nstream\n", head);
    if (!s.startsWith("<< ", head) || dictEnd < 0 || dictEnd > s.indexOf("\nendobj\n", head)) continue;
    const dict = s.slice(head, dictEnd);
    if (!dict.includes("/FlateDecode") || dict.includes("/Subtype /Image")) continue;
    const from = dictEnd + " >>\nstream\n".length;
    const length = Number(/\/Length (\d+)/.exec(dict)?.[1]);
    assert.equal(s.slice(from + length, from + length + 10), "\nendstream", "stream length matches");
    text.push(inflateSync(pdf.subarray(from, from + length)).toString("latin1"));
  }
  return { s, objects: count - 1, content: text.join("\n") };
}

test("the PDF is well-formed: cover, contents with page numbers, chapters, header and footer", () => {
  const { pdf, pages } = renderCmReportPdf(sampleReport(), { title: "Laporan CM — CM-00012" });
  assert.equal(pdf.subarray(0, 8).toString("latin1"), "%PDF-1.4");
  const { s, content } = readPdf(pdf);
  assert.equal(pages, 9, "cover + document control + 7 chapters");
  assert.match(s, /\/Type \/Pages \/Kids \[[^\]]+\] \/Count 9/);
  assert.match(s, /\/BaseFont \/Helvetica-Bold \/Encoding \/WinAnsiEncoding/);
  assert.match(s, /\/SMask \d+ 0 R/, "the transparent logo has a soft mask");
  for (const t of ["(CM-00012)", "(LAPORAN CORRECTIVE MAINTENANCE \\(CM\\))", "(BAB 1. INFORMASI UMUM & LINGKUNGAN SISTEM)", "(Selasa, 01 Desember 2026 | 09:00 \\226 12:30 WIB)", "|   Halaman )"]) {
    assert.ok(content.includes(t), `missing ${t}`);
  }
  // Table of contents: BAB 7 is on page 9.
  assert.match(content, /\(LEMBAR PENGESAHAN & PENUTUPAN PEKERJAAN \\\(SIGN-OFF\\\)\) Tj ET[\s\S]*?\(9\) Tj ET/);
  assert.ok(content.includes("( dari )") && content.includes("(9)"), "Halaman X dari 9");
});

test("long reports flow onto more pages; unreadable pictures don't stop the PDF", () => {
  const data = sampleReport();
  data.tables.timeline = Array.from({ length: 80 }, (_, i) => ({ time: "2026-12-01T09:00", party: "PT Virtus Tech.", activity: `Langkah ${i + 1}: pemeriksaan lanjutan pada komponen dan dokumentasi hasil.` }));
  data.tables.actions![0].detail = "Penjelasan panjang. ".repeat(400);
  data.images.logoVendor = "data:image/png;base64,AAAA";
  const { pdf, pages } = renderCmReportPdf(data, { title: "t" });
  assert.ok(pages > 11, `pages: ${pages}`);
  readPdf(pdf);
});

test("report dates and the resolution summary", () => {
  assert.equal(reportDate("2026-12-01"), "01/12/2026");
  assert.equal(reportDate("2026-12-06", true), "Minggu, 06 Desember 2026");
  assert.equal(reportDate(""), "");
  const summary = cmResolutionSummary(sampleReport(), "CM-Report-CM-00012.pdf");
  assert.match(summary, /^Root cause: Partisi \/var/);
  assert.match(summary, /1\. Backup: Backup konfigurasi/);
  assert.match(summary, /Post-check: 2 of 3 OK/);
  assert.match(summary, /CM report: CM-Report-CM-00012\.pdf$/);
});

test("fixed template text is locked; the checklist lists only what has to be filled in", () => {
  // Headings and standard paragraphs are fixed; values such as the customer or the root cause are not
  for (const key of ["title", "h_bab1", "introBab1", "signoffIntro"]) assert.ok(CM_FIXED_FIELDS.includes(key), key);
  for (const key of ["customer", "rootCause", "components"]) assert.ok(!CM_FIXED_FIELDS.includes(key), key);

  const full = cmChecklist(sampleReport());
  assert.ok(full.length > 0);
  assert.ok(full.every((i) => i.state !== "missing"), JSON.stringify(full.filter((i) => i.state === "missing")));
  assert.ok(!full.some((i) => i.target.kind === "field" && CM_FIXED_FIELDS.includes(i.target.key)), "fixed text is not on the checklist");

  const data = sampleReport();
  data.fields.components = "";
  const items = cmChecklist(data);
  const components = items.find((i) => i.target.kind === "field" && i.target.key === "components");
  assert.equal(components?.state, "missing");
  // Every missing item is also a problem that stops Confirm
  const problems = cmReportProblems(data);
  assert.ok(problems.some((p) => p.target.kind === "field" && p.target.key === "components"));
});

test("logo normalizer trims whitespace margins and centers onto fixed 600 × 240 PNG", () => {
  // Build a 100 × 100 white PNG with a small 20 × 10 red rectangle in the center.
  const sw = 100;
  const sh = 100;
  const rgba = new Uint8Array(sw * sh * 4);
  for (let i = 0; i < sw * sh; i++) {
    rgba[i * 4] = 255;
    rgba[i * 4 + 1] = 255;
    rgba[i * 4 + 2] = 255;
    rgba[i * 4 + 3] = 255;
  }
  for (let y = 45; y < 55; y++) {
    for (let x = 40; x < 60; x++) {
      const i = (y * sw + x) * 4;
      rgba[i] = 200;
      rgba[i + 1] = 20;
      rgba[i + 2] = 20;
      rgba[i + 3] = 255;
    }
  }
  const inputUrl = `data:image/png;base64,${encodePngRgba(sw, sh, rgba).toString("base64")}`;
  const outUrl = normalizeLogoDataUrl(inputUrl);
  const parsed = parseDataUrl(outUrl);
  assert.ok(parsed);
  const img = decodeImage(parsed.bytes);
  assert.equal(img.kind, "raw");
  assert.equal(img.width, LOGO_WIDTH);
  assert.equal(img.height, LOGO_HEIGHT);
  // Center pixel should be red (trimmed & scaled up to fill the inner frame).
  const mid = Math.floor(LOGO_HEIGHT / 2) * LOGO_WIDTH + Math.floor(LOGO_WIDTH / 2);
  assert.ok(img.pixels[mid * 3] > 180 && img.pixels[mid * 3 + 1] < 40, "center pixel is the scaled logo artwork");
  // Outer corner should be transparent padding.
  assert.equal(img.alpha?.[0], 0);
});
