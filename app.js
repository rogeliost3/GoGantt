'use strict';
/* ===== GoGantt: estado y utilidades ===== */
const $ = s => document.querySelector(s);
const DEF_TAREAS = [
  { id: 1, nombre: 'estudio', computa: true },
  { id: 2, nombre: 'hacer tests', computa: false },
  { id: 3, nombre: 'repasar', computa: false }];
const estado = { tiempo: [], tareas: JSON.parse(JSON.stringify(DEF_TAREAS)), temas: [],
  params: { maxPagHora: 4, acumular: true, umbral: 2 }, gantt: null };

// Escapa texto para insertarlo de forma segura en HTML.
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Convierte 2026-11-12 en 12/11/2026.
const fmt = f => f.split('-').reverse().join('/');
// Devuelve la tarea por id (o una tarea vacía si fue borrada).
const tareaDe = id => estado.tareas.find(t => t.id == id) || { id, nombre: '?', computa: false };
// Id de la primera tarea que computa (por defecto para horas nuevas).
const tareaDefecto = () => (estado.tareas.find(t => t.computa) || estado.tareas[0]).id;
// Fecha siguiente a la última introducida (o hoy) en formato yyyy-mm-dd.
function siguienteFecha() {
  const u = estado.tiempo.map(d => d.fecha).filter(Boolean).sort().pop();
  const d = u ? new Date(u + 'T12:00:00') : new Date(Date.now() - 864e5);
  d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10);
}

/* ===== IndexedDB ===== */
let db;
// Abre (o crea) la base de datos local.
function abrirDB() {
  return new Promise((ok, ko) => {
    const r = indexedDB.open('gogantt', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => { db = r.result; ok(); };
    r.onerror = () => ko(r.error);
  });
}
// Lee un valor por clave.
const idbGet = k => new Promise((ok, ko) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => ok(q.result); q.onerror = () => ko(q.error); });
// Guarda un valor por clave.
const idbSet = (k, v) => new Promise((ok, ko) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = ok; t.onerror = () => ko(t.error); });
// Carga todas las tablas y el gantt guardados al arrancar.
async function cargarTodo() { for (const k of ['tiempo', 'tareas', 'temas', 'params', 'gantt']) { const v = await idbGet(k); if (v !== undefined) estado[k] = v; } }
// Persiste una parte del estado en IndexedDB.
const guardar = k => idbSet(k, estado[k]).catch(console.error);

/* ===== Archivos JSON / descargas ===== */
// Descarga un texto como archivo mediante un enlace temporal.
function descargar(nombre, txt, tipo) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: tipo })); a.download = nombre; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
}
// Guarda JSON donde elija el usuario (selector de archivos si el navegador lo permite; si no, descarga).
async function guardarJSON(nombre, datos) {
  const txt = JSON.stringify(datos, null, 1);
  if (window.showSaveFilePicker) {
    try { const h = await showSaveFilePicker({ suggestedName: nombre, types: [{ accept: { 'application/json': ['.json'] } }] });
      const w = await h.createWritable(); await w.write(txt); await w.close(); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  descargar(nombre, txt, 'application/json');
}
// Pide al usuario un archivo JSON y devuelve su contenido (o null si no es válido).
function cargarJSON() {
  return new Promise(ok => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = '.json,application/json';
    i.onchange = async () => { try { ok(JSON.parse(await i.files[0].text())); } catch { alert('Archivo no válido'); ok(null); } };
    i.click();
  });
}

/* ===== Navegación y edición de tablas ===== */
// Muestra una pantalla ('main','tiempo','tareas','temas').
function ir(p) {
  document.querySelectorAll('.pantalla').forEach(s => s.hidden = s.id !== 'p-' + p);
  p === 'main' ? refrescarMain() : pintarEditor(p);
}
// Genera las opciones del combo de tareas ("estudio computa", "repasar"...).
const opcionesTarea = sel => estado.tareas.map(t => `<option value="${t.id}"${t.id == sel ? ' selected' : ''}>${esc(t.nombre)}${t.computa ? ' computa' : ''}</option>`).join('');
// Dibuja el editor de una tabla.
function pintarEditor(t) {
  let h = '';
  estado[t].forEach((r, i) => {
    const a = `data-t="${t}" data-i="${i}"`;
    if (t === 'tiempo') h += `<div class="fila"><input type="date" ${a} data-f="fecha" value="${r.fecha}">
      <input type="number" min="1" max="16" ${a} data-f="horas" value="${r.horas}"> h
      <button data-del="${t}" data-i="${i}">✕</button><div class="horas">` +
      r.tareas.map((id, j) => `<label>H${j + 1}<select ${a} data-j="${j}" data-f="tarea">${opcionesTarea(id)}</select></label>`).join('') + '</div></div>';
    else if (t === 'tareas') h += `<div class="fila"><input class="gr" ${a} data-f="nombre" value="${esc(r.nombre)}">
      <label><input type="checkbox" ${a} data-f="computa" ${r.computa ? 'checked' : ''}> computa</label>
      <button data-del="${t}" data-i="${i}">✕</button></div>`;
    else h += `<div class="fila"><input class="gr" ${a} data-f="nombre" value="${esc(r.nombre)}" placeholder="Tema">
      <input type="number" min="1" ${a} data-f="paginas" value="${r.paginas}"> págs
      <button data-del="${t}" data-i="${i}">✕</button></div>`;
  });
  $('#ed-' + t).innerHTML = h;
}
// Añade una fila nueva a una tabla.
function anadir(t) {
  if (t === 'tiempo') estado.tiempo.push({ fecha: siguienteFecha(), horas: 2, tareas: [tareaDefecto(), tareaDefecto()] });
  if (t === 'tareas') estado.tareas.push({ id: Math.max(0, ...estado.tareas.map(x => x.id)) + 1, nombre: 'nueva', computa: false });
  if (t === 'temas') estado.temas.push({ nombre: 'Tema ' + (estado.temas.length + 1), paginas: 10 });
  guardar(t); pintarEditor(t);
}
// Borra una fila (en tareas, las horas que la usaban pasan a la tarea por defecto).
function borrar(t, i) {
  if (t === 'tareas' && estado.tareas.length <= 1) return alert('Debe quedar al menos una tarea');
  const [x] = estado[t].splice(i, 1);
  if (t === 'tareas') { estado.tiempo.forEach(d => d.tareas = d.tareas.map(id => id === x.id ? tareaDefecto() : id)); guardar('tiempo'); }
  guardar(t); pintarEditor(t);
}
// Aplica un cambio hecho en un campo del editor o en los parámetros.
function alCambiar(e) {
  const el = e.target, d = el.dataset;
  if (d.p) { estado.params[d.p] = el.type === 'checkbox' ? el.checked : +el.value; return guardar('params'); }
  if (!d.t) return;
  const t = d.t, r = estado[t][+d.i], v = el.type === 'checkbox' ? el.checked : el.value;
  if (d.f === 'tarea') r.tareas[+d.j] = +v;
  else if (d.f === 'horas') {
    const n = Math.max(1, Math.min(16, +v || 1)); while (r.tareas.length < n) r.tareas.push(tareaDefecto());
    r.tareas.length = n; r.horas = n; pintarEditor(t);
  } else r[d.f] = (d.f === 'paginas') ? Math.max(0, +v || 0) : v;
  guardar(t);
}
// Carga una tabla desde un archivo JSON.
async function cargarTabla(t) {
  const datos = await cargarJSON(); if (!Array.isArray(datos)) return;
  estado[t] = datos;
  if (t === 'tiempo') estado.tiempo.forEach(d => { while (d.tareas.length < d.horas) d.tareas.push(tareaDefecto()); d.tareas.length = d.horas; });
  guardar(t); pintarEditor(t);
}

/* ===== Pantalla principal ===== */
// Comprueba que haya datos en las tres tablas.
function faltan() {
  const f = [];
  if (!estado.tiempo.some(d => d.fecha && +d.horas > 0)) f.push('días con fecha y horas');
  if (!estado.temas.length || !estado.temas.every(t => +t.paginas > 0)) f.push('temas con páginas mayores que 0');
  if (!estado.tareas.length) f.push('tareas');
  return f;
}
// Refresca parámetros, botón de calcular y gantt al volver a la principal.
function refrescarMain() {
  document.querySelectorAll('[data-p]').forEach(i => { const v = estado.params[i.dataset.p]; i.type === 'checkbox' ? i.checked = v : i.value = v; });
  const f = faltan();
  $('#btnCalc').disabled = f.length > 0;
  $('#faltan').textContent = f.length ? 'Falta: ' + f.join(', ') : '';
  pintarGantt();
}
// Actualiza la barra de progreso (0-100).
function progreso(p) { $('#barra').hidden = false; $('#barraIn').style.width = p + '%'; $('#barraIn').textContent = p + '%'; }
const pausa = () => new Promise(r => setTimeout(r, 0));

/* ===== Cálculo del Gantt ===== */
// Reparte las páginas de los temas entre las horas que computan y asigna tests/repasos.
async function calcular() {
  const P = estado.params, avisos = [];
  $('#btnCalc').disabled = true; $('#exportes').hidden = true; progreso(0);
  const dias = estado.tiempo.filter(d => d.fecha && d.horas > 0).sort((a, b) => a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0);
  const slots = [];
  dias.forEach((d, di) => d.tareas.slice(0, d.horas).forEach((id, h) => slots.push({ di, h, fecha: d.fecha, tarea: id, comp: tareaDe(id).computa })));
  const temas = estado.temas.map(t => ({ nombre: t.nombre, pag: +t.paginas, resta: +t.paginas, horas: 0 }));
  const total = temas.reduce((a, t) => a + t.pag, 0), S = slots.filter(s => s.comp).length;
  if (!S) { progreso(0); $('#avisos').innerHTML = '<div class="aviso">No hay ninguna hora con una tarea que compute.</div>'; $('#btnCalc').disabled = false; return; }
  const ppH = total / S, ultimo = {};
  slots.forEach((s, k) => { if (s.comp) ultimo[s.di] = k; });
  let ti = 0, rr = 0;
  for (let k = 0; k < slots.length; k++) {
    const s = slots[k], items = []; s.items = items;
    if (s.comp) {
      let cap = ppH;
      while (cap > 1e-9 && ti < temas.length) {
        const t = temas[ti], u = Math.min(cap, t.resta);
        t.resta -= u; cap -= u; t.horas += u / ppH; items.push({ i: ti, pag: u });
        if (t.resta < 1e-9) ti++;
      }
      // Acumular: si lo que queda del tema abierto es muy poco, se estudia ya al final de este día.
      if (P.acumular && k === ultimo[s.di] && ti < temas.length) {
        const t = temas[ti];
        if (t.resta > 0 && t.resta < t.pag && t.resta <= P.umbral) {
          items.push({ i: ti, pag: t.resta }); t.horas += t.resta / ppH; t.resta = 0; ti++;
        }
      }
      const pags = items.reduce((a, x) => a + x.pag, 0);
      if (pags > P.maxPagHora + 1e-9) s.exceso = pags;
    } else {
      // Test o repaso: se rota entre los temas ya empezados (o todos si aún no hay ninguno).
      const n = temas.filter(t => t.resta < t.pag).length || temas.length;
      items.push({ i: rr++ % n, pag: 0 });
    }
    if (k % 8 === 0) { progreso(Math.round(k / slots.length * 100)); await pausa(); }
  }
  if (ppH > P.maxPagHora + 1e-9) {
    const falta = Math.ceil(total / P.maxPagHora - S), libres = slots.length - S;
    avisos.push(`El tiempo no es suficiente: con ${S} h de estudio necesitas ${ppH.toFixed(1)} págs/h (máx. ${P.maxPagHora}). Faltan ${falta} h de estudio. Aconsejo reducir las horas de tests y repasos (hay ${libres} h dedicadas a ellos) o ampliar los días.`);
  }
  const ex = slots.filter(s => s.exceso);
  if (ex.length) avisos.push(`${ex.length} hora(s) superan el máximo de ${P.maxPagHora} págs/h (por ejemplo el ${fmt(ex[0].fecha)}: ${ex[0].exceso.toFixed(1)} págs).`);
  slots.forEach(s => s.nombre = tareaDe(s.tarea).nombre);
  estado.gantt = { generado: new Date().toISOString(), ppH, avisos,
    dias: dias.map(d => ({ fecha: d.fecha, horas: Math.min(d.horas, d.tareas.length) })), slots, temas };
  await guardar('gantt'); progreso(100);
  pintarGantt(); $('#btnCalc').disabled = false;
  try { await guardarJSON('gantt.json', estado.gantt); } catch (e) { console.error(e); }
}

/* ===== Representación del Gantt ===== */
// Construye la tabla HTML del Gantt (temas en vertical, días/horas en horizontal).
function tablaGantt() {
  const g = estado.gantt;
  let h = '<table class="gantt"><thead><tr><th class="tm" rowspan="2">Tema</th>' + g.dias.map(d => `<th colspan="${d.horas}">${fmt(d.fecha)}</th>`).join('') + '</tr><tr>' +
    g.slots.map(s => `<th>${s.h + 1}</th>`).join('') + '</tr></thead><tbody>';
  g.temas.forEach((t, i) => {
    h += `<tr><th class="tm">${esc(t.nombre)}<br><small>${t.horas.toFixed(1)} h · ${t.pag} págs</small></th>`;
    g.slots.forEach(s => {
      const it = s.items.find(x => x.i === i);
      h += it ? `<td class="t${s.tarea % 4}" title="${esc(s.nombre)}">${esc(s.nombre[0].toUpperCase())}${it.pag ? ' ' + +it.pag.toFixed(1) : ''}</td>` : '<td></td>';
    });
    h += '</tr>';
  });
  return h + '</tbody></table>';
}
// Muestra avisos, botones de exportación y el Gantt en el lienzo.
function pintarGantt() {
  const g = estado.gantt; if (!g) return;
  $('#avisos').innerHTML = g.avisos.length ? g.avisos.map(a => `<div class="aviso">${esc(a)}</div>`).join('') : '<div class="aviso ok">El tiempo disponible es suficiente.</div>';
  $('#lienzo').innerHTML = tablaGantt(); $('#exportes').hidden = false;
}
// Exporta a Excel (tabla HTML con extensión .xls, que Excel abre directamente).
function exportarExcel() {
  descargar('gantt.xls', '\ufeff<html><head><meta charset="utf-8"></head><body>' + tablaGantt() + '</body></html>', 'application/vnd.ms-excel');
}
// Exporta un listado: por fecha, cada hora con su tarea y tema(s).
function exportarListado() {
  const g = estado.gantt; let txt = '';
  g.dias.forEach((d, di) => {
    txt += `${fmt(d.fecha)}\n`;
    g.slots.filter(s => s.di === di).forEach(s => {
      const tm = s.items.map(x => g.temas[x.i].nombre + (x.pag ? ` (${+x.pag.toFixed(1)} págs)` : '')).join(' + ');
      txt += `  Hora ${s.h + 1}: ${s.nombre} - ${tm}\n`;
    });
    txt += '\n';
  });
  descargar('gantt-listado.txt', txt, 'text/plain');
}

/* ===== Lienzo con zoom y desplazamiento ===== */
const vp = $('#vp'), lienzo = $('#lienzo'), ptrs = new Map(); let tx = 0, ty = 0, z = 1;
// Aplica desplazamiento y zoom actuales.
const aplicar = () => lienzo.style.transform = `translate(${tx}px,${ty}px) scale(${z})`;
// Cambia el zoom en un factor f manteniendo fijo el punto (cx,cy).
function zoomEn(f, cx, cy) {
  const nz = Math.min(4, Math.max(.25, z * f)), r = nz / z;
  tx = cx - (cx - tx) * r; ty = cy - (cy - ty) * r; z = nz; aplicar();
}
// Datos de los dos dedos: punto medio y distancia.
function geom() { const [a, b] = [...ptrs.values()]; return { mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; }
vp.addEventListener('pointerdown', e => { vp.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); });
vp.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId)) return;
  if (ptrs.size === 1) { const p = ptrs.get(e.pointerId); tx += e.clientX - p.x; ty += e.clientY - p.y; aplicar(); }
  else if (ptrs.size === 2) {
    const a = geom(); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); const b = geom(), r = vp.getBoundingClientRect();
    tx += b.mx - a.mx; ty += b.my - a.my; zoomEn(b.d / a.d, b.mx - r.left, b.my - r.top); return;
  }
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
});
['pointerup', 'pointercancel'].forEach(ev => vp.addEventListener(ev, e => ptrs.delete(e.pointerId)));
vp.addEventListener('wheel', e => { e.preventDefault(); const r = vp.getBoundingClientRect(); zoomEn(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top); }, { passive: false });

/* ===== Arranque ===== */
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.ir) ir(d.ir); else if (d.add) anadir(d.add); else if (d.del) borrar(d.del, +d.i);
  else if (d.save) guardarJSON(d.save + '.json', estado[d.save]); else if (d.load) cargarTabla(d.load);
});
document.addEventListener('change', alCambiar);
document.addEventListener('input', e => { const d = e.target.dataset; if (d.f === 'nombre' || d.f === 'paginas' || d.p) alCambiar(e); });
$('#btnCalc').onclick = calcular; $('#btnXls').onclick = exportarExcel; $('#btnLista').onclick = exportarListado;
// Inicia la aplicación: abre la BD, carga datos y muestra la pantalla principal.
(async function iniciar() { try { await abrirDB(); await cargarTodo(); } catch (e) { console.error(e); } if (!estado.tareas.length) estado.tareas = JSON.parse(JSON.stringify(DEF_TAREAS)); ir('main'); })();
