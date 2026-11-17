'use strict';
/* ===== Estado y utilidades ===== */
const $ = s => document.querySelector(s);
// Copia profunda de un objeto simple.
const clonar = o => JSON.parse(JSON.stringify(o));
// Fecha de hoy (yyyy-mm-dd).
const hoy = () => new Date().toISOString().slice(0, 10);
// Suma n días a una fecha yyyy-mm-dd.
const sumaDias = (f, n) => { const d = new Date(f + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
// Escapa texto para insertarlo en HTML.
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Convierte 2026-11-12 en 12/11/2026.
const fmt = f => f.split('-').reverse().join('/');
const DEF_TAREAS = [{ tipo: 'estudio', nombre: 'Estudio', prioridad: 1 }, { tipo: 'test', nombre: 'Test', prioridad: 2 }, { tipo: 'repaso', nombre: 'Repasar', prioridad: 3 }];
const DEF_PARAMS = { desde: '', inicio: hoy(), fin: '', horas: 3, maxPagHora: 4, x: 3, y: 5 };
const estado = { tiempo: [], tareas: clonar(DEF_TAREAS), temas: [], avance: [], params: { ...DEF_PARAMS }, gantt: null };
// Nombre editable de una tarea según su tipo (estudio, test, repaso).
const nombreDe = tipo => (estado.tareas.find(t => t.tipo === tipo) || { nombre: tipo }).nombre;
// Descripción de cada tipo de hora del Gantt y su abreviatura/color.
const DESC = {
  estudio: () => nombreDe('estudio'), test: () => nombreDe('test'), repTest: () => nombreDe('test') + ' (repetición)',
  testBloque: () => nombreDe('test') + ' de repaso', repResumen: () => nombreDe('repaso') + ' de resúmenes',
  repLibre: () => nombreDe('repaso') + ' libre', libre: () => 'Libre' };
const ABR = { estudio: ['E', 't1'], test: ['T', 't2'], repTest: ['T2', 't2'], testBloque: ['TR', 't2'], repResumen: ['R', 't3'], repLibre: ['RL', 't3'], libre: ['·', 't0'] };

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
// Carga los datos guardados y migra los de la versión anterior.
async function cargarTodo() {
  for (const k of ['tiempo', 'tareas', 'temas', 'avance', 'params', 'gantt']) { const v = await idbGet(k); if (v !== undefined) estado[k] = v; }
  estado.params = { ...DEF_PARAMS, ...estado.params };
  if (!estado.tareas.every(t => t.tipo)) estado.tareas = clonar(DEF_TAREAS);
  estado.tiempo = estado.tiempo.some(d => 'horas' in d) ? [] : estado.tiempo.filter(d => d.fecha);
  if (estado.gantt && estado.gantt.v !== 2) estado.gantt = null;
}
// Persiste una parte del estado en IndexedDB.
const guardar = k => idbSet(k, estado[k]).catch(console.error);

/* ===== Archivos JSON / descargas ===== */
// Descarga un texto como archivo mediante un enlace temporal.
function descargar(nombre, txt, tipo) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: tipo })); a.download = nombre; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
}
// Guarda JSON donde elija el usuario (selector si el navegador lo permite; si no, descarga).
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
// Asegura una fila de avance por cada tema.
function syncAvance() { const a = estado.avance; while (a.length < estado.temas.length) a.push({ estudiadas: 0, test: false }); a.length = estado.temas.length; }
// Rellena el avance con lo que el Gantt actual planificaba antes de la fecha de replanificación.
function rellenarPlan() {
  const g = estado.gantt, desde = estado.params.desde || hoy(); if (!g) return alert('Primero calcula el Gantt.');
  syncAvance();
  estado.avance.forEach((r, i) => {
    const pas = g.slots.filter(s => s.fecha < desde && s.items.some(x => x.i === i));
    r.estudiadas = Math.min(+estado.temas[i].paginas, Math.round(pas.filter(s => s.tipo === 'estudio').reduce((a, s) => a + s.items[0].pag, 0) * 10) / 10);
    r.test = pas.some(s => s.tipo === 'test');
  });
  guardar('avance'); pintarEditor('avance');
}
// Pone el avance a cero (vuelve a planificar todo el temario).
function avanceCero() { estado.avance = []; syncAvance(); guardar('avance'); pintarEditor('avance'); }
// Dibuja el editor de una tabla.
function pintarEditor(t) {
  let h = '';
  if (t === 'avance') {
    syncAvance(); $('#desde').value = estado.params.desde || hoy();
    $('#ed-avance').innerHTML = estado.avance.map((r, i) => { const a = `data-t="avance" data-i="${i}"`, tm = estado.temas[i];
      return `<div class="fila"><span class="gr">${esc(tm.nombre)} <small>(${tm.paginas} págs)</small></span>
      <input type="number" min="0" step="any" max="${tm.paginas}" ${a} data-f="estudiadas" value="${r.estudiadas}"> págs estudiadas
      <label><input type="checkbox" ${a} data-f="test"${r.test ? ' checked' : ''}> test hecho</label></div>`; }).join('');
    return;
  }
  estado[t].forEach((r, i) => {
    const a = `data-t="${t}" data-i="${i}"`, del = `<button data-del="${t}" data-i="${i}">✕</button>`;
    if (t === 'tiempo') h += `<div class="fila"><label>Desde <input type="date" ${a} data-f="fecha" value="${r.fecha}"></label>
      <label>Hasta <input type="date" ${a} data-f="hasta" value="${r.hasta || ''}"></label>${del}</div>`;
    else if (t === 'tareas') h += `<div class="fila"><input class="gr" ${a} data-f="nombre" value="${esc(r.nombre)}">
      <label>Prioridad <input type="number" min="1" max="9" ${a} data-f="prioridad" value="${r.prioridad}"></label></div>`;
    else h += `<div class="fila"><input class="gr" ${a} data-f="nombre" value="${esc(r.nombre)}" placeholder="Tema">
      <input type="number" min="0.1" step="any" ${a} data-f="paginas" value="${r.paginas}"> págs ${del}</div>`;
  });
  $('#ed-' + t).innerHTML = h;
}
// Añade una fila nueva a una tabla (tiempo o temas).
function anadir(t) {
  if (t === 'tiempo') estado.tiempo.push({ fecha: estado.params.inicio || hoy(), hasta: '' });
  if (t === 'temas') estado.temas.push({ nombre: 'Tema ' + (estado.temas.length + 1), paginas: 10 });
  guardar(t); pintarEditor(t);
}
// Borra una fila.
function borrar(t, i) { estado[t].splice(i, 1); guardar(t); pintarEditor(t); }
// Aplica un cambio hecho en un campo del editor o en los parámetros.
function alCambiar(e) {
  const el = e.target, d = el.dataset;
  if (d.p) { estado.params[d.p] = el.type === 'number' ? +el.value : el.value; guardar('params'); return actualizarBoton(); }
  if (!d.t) return;
  const r = estado[d.t][+d.i], num = d.f === 'paginas' || d.f === 'prioridad' || d.f === 'estudiadas';
  r[d.f] = el.type === 'checkbox' ? el.checked : num ? Math.max(0, +el.value || 0) : el.value;
  guardar(d.t);
}
// Carga una tabla desde un archivo JSON.
async function cargarTabla(t) {
  const datos = await cargarJSON(); if (!Array.isArray(datos)) return;
  if (t === 'tareas' && !datos.every(x => x.tipo)) return alert('Archivo de tareas no válido');
  estado[t] = datos; guardar(t); pintarEditor(t);
}

/* ===== Pantalla principal ===== */
// Devuelve la lista de datos que faltan para poder calcular.
function faltan() {
  const f = [], P = estado.params;
  if (!P.inicio) f.push('fecha de inicio');
  if (!P.fin) f.push('fecha final'); else if (P.inicio && P.fin < P.inicio) f.push('fecha final posterior al inicio');
  if (!estado.temas.length || !estado.temas.every(t => +t.paginas > 0)) f.push('temas con páginas mayores que 0');
  if (!(P.horas >= 2)) f.push('al menos 2 horas diarias');
  return f;
}
// Redondea a 2 decimales (evita restos como 1.7000000000000002).
const r2 = v => Math.round(v * 100) / 100;
// ¿Hay avance indicado y un Gantt previo sobre el que replanificar?
const hayAvance = () => !!estado.gantt && estado.gantt.temas.length === estado.temas.length && estado.avance.some(r => r.estudiadas > 0 || r.test);
// Activa o desactiva el botón Calcular y muestra qué falta.
function actualizarBoton() { const f = faltan(); $('#btnCalc').disabled = f.length > 0; $('#faltan').textContent = f.length ? 'Falta: ' + f.join(', ') : hayAvance() ? `Se tendrá en cuenta tu avance: se replanifica desde el ${fmt(estado.params.desde || hoy())}. Para calcular desde cero: Avance → Poner a cero.` : ''; }
// Refresca parámetros, botón y Gantt al volver a la principal.
function refrescarMain() {
  document.querySelectorAll('[data-p]').forEach(i => i.value = estado.params[i.dataset.p]);
  actualizarBoton(); pintarGantt();
}
// Actualiza la barra de progreso (0-100).
function progreso(p) { $('#barra').hidden = false; $('#barraIn').style.width = p + '%'; $('#barraIn').textContent = p + '%'; }
const pausa = () => new Promise(r => setTimeout(r, 0));

/* ===== Algoritmo de planificación ===== */
// Lista los días entre inicio y fin, quitando los no disponibles.
function diasDisponibles(desde) {
  const P = estado.params, ex = new Set();
  estado.tiempo.forEach(r => { if (!r.fecha) return; const fin = r.hasta && r.hasta >= r.fecha ? r.hasta : r.fecha; for (let f = r.fecha; f <= fin; f = sumaDias(f, 1)) ex.add(f); });
  const dias = []; for (let f = desde && desde > P.inicio ? desde : P.inicio; f <= P.fin; f = sumaDias(f, 1)) if (!ex.has(f)) dias.push(f);
  return dias;
}
// Intenta colocar todo el plan con unas opciones o y un ritmo de qm págs/hora; devuelve las horas por día, o null si no cabe.
function simular(o, qm) {
  const { dias, H, temas } = o, nE = dias.length - o.y, g = [[]];
  let d = 0, pend = null, blq = [], gi = 0;
  // Decide si el grupo nº gi lleva repaso: se hacen o.k repasos repartidos de forma uniforme entre los m grupos posibles.
  const hacerBloque = n => { const m = Math.floor(temas.filter(t => t.pag > 0 || (o.test && t.pend !== false)).length / o.x); return o.k >= m || Math.floor(n * o.k / m) > Math.floor((n - 1) * o.k / m); };
  if (nE <= 0) return null;
  // Pasa al día siguiente; si hay un test pendiente de repetir, ocupa su primera hora.
  const nuevoDia = () => { if (++d >= nE) throw 0; g[d] = []; if (pend != null) { g[d].push({ tipo: 'repTest', items: [{ i: pend, pag: 0 }] }); pend = null; } };
  // Añade una hora al plan (cambiando de día si el actual está lleno).
  const poner = (tipo, items) => { if (g[d].length >= H) nuevoDia(); g[d].push({ tipo, items }); };
  try {
    temas.forEach((t, i) => {
      // Replanificación: un tema sin páginas pendientes solo necesita su test (si no está hecho).
      const hazTest = o.test && (t.pag > 0 || t.pend !== false);
      if (!(t.pag > 0) && !hazTest) return;
      if (g[d].length >= H) nuevoDia();
      // Estudio al máximo ritmo: qm págs por hora y, en la última hora del tema, lo que quede.
      const pags = Array.from({ length: Math.ceil(t.pag / qm) }, (_, k) => Math.min(qm, r2(t.pag - k * qm)));
      // Si la última hora quedaría con 1 sola página, se suma a la hora anterior (se supera el máximo en esa hora).
      if (pags.length > 1 && pags[pags.length - 1] <= 1) pags.splice(-2, 2, pags[pags.length - 2] + pags[pags.length - 1]);
      pags.forEach(pag => poner('estudio', [{ i, pag }]));
      // El test va justo después del estudio (cae en la última hora del día cuando encaja); la siguiente tarea ocupa las horas que sobren.
      if (hazTest) { poner('test', [{ i, pag: 0 }]); if (o.repTest) pend = i; }
      blq.push(i);
      if (o.bloques && blq.length >= o.x && (++gi, hacerBloque(gi))) {
        // Repaso por bloques: una sola hora de resúmenes de los x temas y después un test de repaso por tema, sin importar cuántos días ocupe. Empieza justo tras el último test.
        pend = null;
        poner('repResumen', blq.map(i2 => ({ i: i2, pag: 0 })));
        blq.forEach(i2 => poner(o.test ? 'testBloque' : 'repResumen', [{ i: i2, pag: 0 }]));
        blq = [];
      } else if (o.bloques && blq.length >= o.x) blq = [];
    });
  } catch { return null; }
  // Completa los días hasta H horas: libres en estudio, repaso libre en los y últimos días.
  return dias.map((f, di) => { const s = (g[di] || []).slice(), fin = di >= nE;
    while (s.length < H) s.push(fin ? { tipo: 'repLibre', items: [{ i: -1 }] } : { tipo: 'libre', items: [] });
    return s.map(x => x.tipo === 'libre' ? { tipo: 'libre', items: [{ i: -1 }] } : x); });
}
// Texto que explica qué se ha recortado respecto al plan completo.
function describirRecortes(c, o0) {
  const m = [];
  if (c.y < o0.y) m.push(`días de repaso final reducidos de ${o0.y} a ${c.y}`);
  if (!c.bloques && o0.bloques) m.push('eliminados los repasos por bloques');
  else if (c.k < o0.k) m.push(`solo se hacen ${c.k} de los ${o0.k} repasos por bloques`);
  if (!c.repTest) m.push('eliminada la repetición del test al día siguiente');
  if (!c.test) m.push('eliminados los tests');
  return m;
}
// Prueba planes de más completo a más recortado (empezando por la tarea de prioridad más baja) y elige el primero que cabe.
async function calcular(replan) {
  const P = estado.params, desde = replan ? (P.desde || hoy()) : '';
  if (replan && (!estado.gantt || estado.gantt.temas.length !== estado.temas.length)) return alert('Primero calcula el Gantt completo (sin cambiar la lista de temas).');
  syncAvance();
  $('#btnCalc').disabled = true; $('#exportes').hidden = true; progreso(0);
  const dias = diasDisponibles(desde), H = Math.max(2, Math.floor(P.horas)), max = Math.max(1, Math.floor(P.maxPagHora));
  const temas = estado.temas.map(t => ({ nombre: t.nombre, pag: r2(Math.max(0.1, +t.paginas)) }));
  // Páginas pendientes de cada tema: las totales menos las ya estudiadas (solo al replanificar).
  const sim = temas.map((t, i) => replan ? { ...t, pag: (rem => rem < 0.05 ? 0 : rem)(r2(Math.max(0, t.pag - estado.avance[i].estudiadas))), pend: !estado.avance[i].test } : t);
  const total = sim.reduce((a, t) => a + t.pag, 0);
  const o0 = { dias, H, temas: sim, x: Math.max(1, Math.floor(P.x)), y: Math.max(0, Math.floor(P.y)), bloques: true, repTest: true, test: true };
  o0.k = Math.floor(sim.filter(t => t.pag > 0 || t.pend !== false).length / o0.x);
  const cands = [o0]; let o = o0;
  [...estado.tareas].sort((a, b) => b.prioridad - a.prioridad).forEach(t => {
    if (t.tipo === 'repaso') {
      // Combinaciones (nº de repasos por bloques k, días finales y) más recortadas que la pedida, de más a menos horas de repaso.
      const por = o0.x + 1, comb = [];
      for (let k = o0.k; k >= 0; k--) for (let y = o0.y; y >= 0; y--) if (k !== o0.k || y !== o0.y) comb.push({ k, y, h: k * por + y * H });
      comb.sort((a, b) => b.h - a.h);
      comb.forEach(c => cands.push({ ...o, k: c.k, y: c.y, bloques: c.k > 0 }));
      o = cands[cands.length - 1];
    }
    if (t.tipo === 'test') { o = { ...o, repTest: false }; cands.push(o); o = { ...o, test: false }; cands.push(o); }
  });
  let res = null, k = 0;
  for (const c of cands) {
    { const qm = max, g = simular(c, qm); if (g) res = { g, c, qm }; if (++k % 3 === 0) { progreso(Math.round(k / cands.length * 100)); await pausa(); } }
    if (res) break;
  }
  $('#btnCalc').disabled = false;
  if (!res) {
    estado.gantt = null; await guardar('gantt'); $('#lienzo').innerHTML = ''; progreso(100);
    const hEst = (dias.length) * H;
    $('#avisos').innerHTML = `<div class="aviso">No cabe ni siquiera solo el estudio: ${total} págs en ${dias.length} días de ${H} h (${hEst} h) exigen ${(total / hEst).toFixed(1)} págs/h y el máximo es ${max}. Amplía las fechas, las horas diarias o el máximo de págs/hora.</div>`;
    return;
  }
  const rec = describirRecortes(res.c, o0), avisos = [];
  avisos.push(rec.length ? 'El tiempo no alcanzaba para todo el plan. Se ha recortado: ' + rec.join('; ') + '.' : 'Cabe todo el plan completo.');
  avisos.push(`Se estudia al ritmo máximo de ${res.qm} págs/hora.`);
  const exc = res.g.flat().filter(x => x.tipo === 'estudio' && x.items[0].pag > max).length;
  if (exc) avisos.push(`En ${exc} hora(s) se superan las ${max} págs/hora para no dedicar una hora entera a una sola página.`);
  // Al replanificar se conservan los días anteriores a la fecha y se añade el plan nuevo a continuación.
  const diasPas = replan ? estado.gantt.dias.filter(d => d.fecha < desde) : [], off = diasPas.length;
  const slots = replan ? estado.gantt.slots.filter(s => s.fecha < desde) : [];
  if (replan) avisos.splice(1, 0, `Plan recalculado desde el ${fmt(desde)} con el avance indicado.`);
  res.g.forEach((s, di) => s.forEach((x, h) => slots.push({ di: di + off, h, fecha: dias[di], tipo: x.tipo, items: x.items })));
  const tem = temas.map((t, i) => { const e = slots.filter(s => s.tipo === 'estudio' && s.items[0].i === i);
    return { nombre: t.nombre, pag: t.pag, horas: e.length, ini: e[0] && e[0].fecha, fin: e.length && e[e.length - 1].fecha }; });
  estado.gantt = { v: 2, generado: new Date().toISOString(), qm: res.qm, avisos, desde, dias: [...diasPas, ...dias.map(f => ({ fecha: f, horas: H }))], slots, temas: tem };
  await guardar('gantt'); progreso(100); pintarGantt();
  try { await guardarJSON('gantt.json', estado.gantt); } catch (e) { console.error(e); }
}

/* ===== Representación del Gantt ===== */
// Construye la tabla HTML del Gantt; con xls=true añade colores y bordes en línea (Excel no usa el CSS de la página).
function tablaGantt(xls) {
  const g = estado.gantt, COL = { t1: '#cfe3ff', t2: '#ffe1b8', t3: '#d4f0d0', t0: '#eeeeee' };
  const bd = 'border:1px solid #888;', bd2 = bd + 'border-bottom:2px solid #333;';
  const cab = xls ? ` style="${bd}background:#dde3f0;font-weight:bold;text-align:center"` : '';
  let h = '<table class="gantt"' + (xls ? ' border="1" style="border-collapse:collapse"' : '') + `><thead><tr><th class="tm" rowspan="2"${xls ? ` style="${bd}background:#dde3f0;font-weight:bold"` : ''}>Tema</th>` +
    g.dias.map(d => `<th colspan="${d.horas}"${cab}>${fmt(d.fecha)}${g.desde && d.fecha < g.desde ? ' ✓' : ''}</th>`).join('') + '</tr><tr>' + g.slots.map(s => `<th${cab}>${s.h + 1}</th>`).join('') + '</tr></thead><tbody>';
  const fila = (i, nombre) => {
    h += `<tr><th class="tm"${xls ? ' style="border:2px solid #333;background:#f4f4f4;text-align:left;vertical-align:top"' : ''}>${nombre}</th>`;
    g.slots.forEach(s => {
      const it = s.items.find(x => x.i === i), cl = ABR[s.tipo][1];
      h += it ? `<td class="${cl}"${xls ? ` style="${bd2}background:${COL[cl]};text-align:center"` : ''} title="${esc(DESC[s.tipo]())}">${ABR[s.tipo][0]}${it.pag ? ' ' + +it.pag.toFixed(1) : ''}</td>`
        : `<td${xls ? ` style="${bd2}"` : ''}></td>`;
    });
    h += '</tr>';
  };
  g.temas.forEach((t, i) => fila(i, `${esc(t.nombre)}<br><small>${t.horas} h de estudio · ${t.pag} págs${t.ini ? '<br>' + fmt(t.ini) + ' → ' + fmt(t.fin) : ''}</small>`));
  fila(-1, 'Libre / repaso final');
  return h + '</tbody></table>';
}
// Muestra avisos, botones de exportación y el Gantt en el lienzo.
function pintarGantt() {
  const g = estado.gantt; if (!g) return;
  $('#avisos').innerHTML = g.avisos.map((a, i) => `<div class="aviso${i === 0 && a.startsWith('Cabe') ? ' ok' : ''}">${esc(a)}</div>`).join('');
  $('#lienzo').innerHTML = tablaGantt(); $('#leyenda').textContent = leyenda(); $('#exportes').hidden = false;
}
// Texto de leyenda con las letras de cada tipo de hora.
const leyenda = () => Object.keys(ABR).map(k => `${ABR[k][0]} = ${DESC[k]()}`).join(' · ');
// Exporta a Excel (tabla HTML con extensión .xls, que Excel abre directamente).
function exportarExcel() { descargar('gantt.xls', '\ufeff<html><head><meta charset="utf-8"></head><body>' + tablaGantt(true) + '<p>' + esc(leyenda()) + '</p></body></html>', 'application/vnd.ms-excel'); }
// Exporta un listado: por fecha, cada hora con su tarea y tema(s).
function exportarListado() {
  const g = estado.gantt; let txt = '';
  g.dias.forEach((d, di) => {
    txt += `${fmt(d.fecha)}\n`;
    g.slots.filter(s => s.di === di).forEach(s => {
      const tm = s.items.filter(x => x.i >= 0).map(x => g.temas[x.i].nombre + (x.pag ? ` (${+x.pag.toFixed(1)} págs)` : '')).join(' + ');
      txt += `  Hora ${s.h + 1}: ${DESC[s.tipo]()}${tm ? ' - ' + tm : ''}\n`;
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
function zoomEn(f, cx, cy) { const nz = Math.min(4, Math.max(.25, z * f)), r = nz / z; tx = cx - (cx - tx) * r; ty = cy - (cy - ty) * r; z = nz; aplicar(); }
// Punto medio y distancia entre los dos dedos.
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
document.addEventListener('input', e => { const d = e.target.dataset, t = e.target.type; if ((d.p && t === 'number') || d.f === 'nombre' || d.f === 'paginas' || d.f === 'prioridad' || d.f === 'estudiadas') alCambiar(e); });
$('#btnCalc').onclick = () => calcular(hayAvance()); $('#btnReplan').onclick = () => { ir('main'); calcular(true); }; $('#btnRellenar').onclick = rellenarPlan; $('#btnCero').onclick = avanceCero; $('#btnXls').onclick = exportarExcel; $('#btnLista').onclick = exportarListado;
// Inicia la aplicación: abre la BD, carga datos y muestra la pantalla principal.
(async function iniciar() { try { await abrirDB(); await cargarTodo(); } catch (e) { console.error(e); } ir('main'); })();
