#!/usr/bin/env node
// Sincroniza la pestaña «Registros» de la hoja de Google con el artefacto
// «Auditoría Meta 35,000» sin que nadie tenga que abrir la página.
//
// Reproduce lo que hace la página al sincronizar (lote único «Hoja de Google
// (automático)») y además recalcula resumen/avance, que es lo que ve el equipo.
//
// Uso:
//   node sync/sync.mjs --sheet hoja.json --db carpeta_db --out carpeta_salida [--resumen-version N]
//
//   hoja.json        respuesta de Google Sheets get_values (Registros!A1:T20000)
//   carpeta_db       volcado de la base del artefacto: lotes/*.json, reg/*.json,
//                    resumen/avance.json (ArtifactData list/get con out_dir)
//   --resumen-version  versión actual del documento resumen/avance
//
// Escribe en carpeta_salida los documentos nuevos y writes-N.json (lotes de
// hasta 50 escrituras para ArtifactData batch). Si la hoja no cambió, imprime
// SIN_CAMBIOS y no genera escrituras.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, l) => (v.startsWith('--') && a.push([v.slice(2), l[i + 1]]), a), []));
for (const k of ['sheet', 'db', 'out']) if (!args[k]) { console.error('Falta --' + k); process.exit(2); }

const CH = 500; // filas por documento reg/, igual que la página
const SECS = JSON.parse(fs.readFileSync(path.join(here, 'secciones.json'), 'utf8')); // [[sección, sector], ...] en el orden de la página
const SEC = new Set(SECS.map(s => s[0]));
const FIELDS = 19; // columnas A..S del formato de simpatizantes (sin Folio)

const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const digits = s => String(s ?? '').replace(/\D/g, '');
const secNum = v => { const d = digits(v); return d ? parseInt(d, 10) : null; };
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const readDir = d => fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.endsWith('.json')).map(f => ({ id: f.slice(0, -5), ...readJson(path.join(d, f)) })) : [];

// ---------- hoja
function sheetRows(raw) {
  let v = raw;
  if (v && v.content) v = v.content;
  if (v && v.result) v = v.result;
  if (v && v.structuredContent) v = v.structuredContent;
  if (v && !Array.isArray(v) && Array.isArray(v.values)) v = v.values;
  if (!Array.isArray(v) || !v.length || norm((v[0] || [])[0]) !== 'nombrecompleto') {
    throw new Error('La hoja no trae la fila de encabezados «Nombre completo» en A1.');
  }
  return v.slice(1).map(r => Array.from({ length: FIELDS }, (_, i) => String((r && r[i]) ?? '').trim())).filter(r => r[0]);
}

// ---------- mismo cálculo que evalRows()/compute() de la página
function evalRows(lotes, chunks) {
  lotes = [...lotes].sort((a, b) => (a.at || '').localeCompare(b.at || ''));
  const order = new Map(lotes.map((l, i) => [l.id, i]));
  const ch = chunks.filter(c => order.has(c.lote)).sort((a, b) => order.get(a.lote) - order.get(b.lote) || a.i - b.i);
  const seen = new Set(), out = [];
  for (const c of ch) for (const r of c.rows) {
    const nombre = String(r[0] || '').trim(); if (!nombre) continue;
    const sc = secNum(r[9]), sd = secNum(r[4]), sv = sc ?? sd;
    const key = nombre.toLowerCase().replace(/\s+/g, ' ') + '|' + digits(r[1]) + '|' + digits(r[2]);
    let estado = 'OK', nota = '';
    if (sv == null) estado = 'Falta sección';
    else if (!SEC.has(sv)) estado = 'Sección inválida';
    else if (!digits(r[1]) && !digits(r[2])) estado = 'Falta teléfono';
    else if (/^(no|n)$/.test(norm(r[17]))) estado = 'Sin autorización';
    else if (/^(baja|duplicado|nolocalizado)$/.test(norm(r[18]))) estado = 'Baja en el libro';
    else if (seen.has(key)) estado = 'Duplicado';
    if (estado === 'OK' || estado === 'Duplicado') seen.add(key);
    if (estado === 'OK' && sc != null && sd != null && sc !== sd) nota = 'Domicilio y credencial en secciones distintas';
    const cuenta = estado === 'OK';
    out.push({ sinc: cuenta && !norm(r[17]), sv, estado, nota, cuenta,
      ver: cuenta && String(r[11]).trim().toLowerCase().replace('í', 'i') === 'si', niv: String(r[10] || '').trim() });
  }
  return out;
}
function resumen(rows) {
  const by = new Map(SECS.map(s => [s[0], { reg: 0, cnt: 0, ver: 0, firme: 0 }]));
  const q = { tot: rows.length, 'Baja en el libro': 0, 'Sin autorización': 0, sinConst: 0, OK: 0, 'Falta sección': 0, 'Sección inválida': 0, 'Falta teléfono': 0, Duplicado: 0, nota: 0, ver: 0, firme: 0, prob: 0, dud: 0, sinNivel: 0 };
  for (const r of rows) {
    q[r.estado]++; if (r.sinc) q.sinConst++; if (r.nota) q.nota++;
    const b = by.get(r.sv); if (b) b.reg++;
    if (r.cuenta) {
      if (b) { b.cnt++; if (r.ver) b.ver++; if (r.niv === 'Firme') b.firme++; }
      if (r.ver) q.ver++;
      const n = r.niv.toLowerCase();
      if (n === 'firme') q.firme++; else if (n === 'probable') q.prob++; else if (n === 'dudoso') q.dud++; else q.sinNivel++;
    }
  }
  return { secs: SECS.map(([s]) => { const b = by.get(s); return [s, b.reg, b.cnt, b.ver, b.firme]; }), q };
}

// ---------- main
const rows = sheetRows(readJson(args.sheet));
const lotes = readDir(path.join(args.db, 'lotes'));
const chunks = readDir(path.join(args.db, 'reg'));
const avPath = path.join(args.db, 'resumen', 'avance.json');
const avance = fs.existsSync(avPath) ? readJson(avPath) : null;

const viejos = lotes.filter(l => l.src === 'hoja');
const filasDe = l => chunks.filter(c => c.lote === l.id).sort((a, b) => a.i - b.i).flatMap(c => c.rows);
if (viejos.length === 1 && JSON.stringify(filasDe(viejos[0])) === JSON.stringify(rows)) {
  console.log('SIN_CAMBIOS ' + rows.length + ' registros en la hoja; el artefacto ya está al día.');
  process.exit(0);
}

const ahora = new Date().toISOString();
const id = 'h' + Date.now().toString(36);
const nuevos = [];
for (let i = 0; i * CH < rows.length; i++) nuevos.push({ id: id + '_' + String(i).padStart(3, '0'), lote: id, i, rows: rows.slice(i * CH, (i + 1) * CH) });
const lote = { name: 'Hoja de Google (automático)', at: ahora, n: rows.length, chunks: nuevos.length, src: 'hoja' };

// Avance con el lote nuevo en lugar de los anteriores de la hoja (los demás lotes, p. ej. el Libro de captura, se respetan).
const quedan = lotes.filter(l => l.src !== 'hoja').concat([{ id, ...lote }]);
const R = resumen(evalRows(quedan, chunks.filter(c => !viejos.some(v => v.id === c.lote)).concat(nuevos)));
const av = { at: ahora, secs: R.secs, q: R.q, ops: (avance && avance.ops) || [], opq: (avance && avance.opq) || { tot: 0, OK: 0, dup: 0, inv: 0, tel: 0 } };

fs.mkdirSync(args.out, { recursive: true });
const out = p => path.resolve(args.out, p);
const writes = [];
for (const c of nuevos) {
  fs.writeFileSync(out(c.id + '.json'), JSON.stringify({ lote: c.lote, i: c.i, rows: c.rows }));
  writes.push({ op: 'set', collection: 'reg', doc_id: c.id, file_path: out(c.id + '.json') });
}
if (rows.length) {
  fs.writeFileSync(out('lote.json'), JSON.stringify(lote));
  writes.push({ op: 'set', collection: 'lotes', doc_id: id, file_path: out('lote.json') });
}
// Documentos reg/ y lotes/ se escriben una sola vez, así que su versión es 1.
for (const l of viejos) {
  for (const c of chunks.filter(c => c.lote === l.id)) writes.push({ op: 'delete', collection: 'reg', doc_id: c.id, if_version: 1 });
  writes.push({ op: 'delete', collection: 'lotes', doc_id: l.id, if_version: 1 });
}
fs.writeFileSync(out('avance.json'), JSON.stringify(av));
const wAv = { op: 'set', collection: 'resumen', doc_id: 'avance', file_path: out('avance.json') };
if (avance) wAv.if_version = parseInt(args['resumen-version'] || '0', 10) || undefined;
if (avance && !wAv.if_version) { console.error('Falta --resumen-version (resumen/avance ya existe).'); process.exit(2); }
writes.push(wAv);

const files = [];
for (let i = 0; i * 50 < writes.length; i++) {
  const f = out('writes-' + (i + 1) + '.json');
  fs.writeFileSync(f, JSON.stringify(writes.slice(i * 50, (i + 1) * 50), null, 1));
  files.push(f);
}
const T = R.secs.reduce((a, s) => (a.reg += s[1], a.cnt += s[2], a), { reg: 0, cnt: 0 });
console.log('CAMBIOS ' + rows.length + ' filas en la hoja → ' + T.cnt + ' cuentan para la meta (' + R.q.tot + ' registros en total, ' + R.q.Duplicado + ' duplicados).');
console.log('Aplica en orden con ArtifactData batch:');
for (const f of files) console.log('  ' + f);
