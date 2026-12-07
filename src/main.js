import './style.css';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import '@tensorflow/tfjs';
import * as cocoSsd from '@tensorflow-models/coco-ssd';
import { registerPlugin } from '@capacitor/core';
import { BleClient } from '@capacitor-community/bluetooth-le';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { Geolocation } from '@capacitor/geolocation';
import { KeepAwake } from '@capacitor-community/keep-awake';

const BotonMedia = registerPlugin('BotonMedia');
const SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const CHAR = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
const MODELO_VISION = 'meta-llama/llama-4-scout-17b-16e-instruct';
const $ = id => document.getElementById(id);
const store = {
  get: k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }
};
let pos = null, rumboUsuario = null, pasos = [], coords = [], cruces = [], t = 1, activa = false;
let ultimo = '', destino = null, lejos = 0, recalc = false, previo = -1, escuchando = false;
let conectando = false, lineaRuta = null, hablando = false, idVoz = 0;

/* ---------- Voz de salida ---------- */
async function decir(txt, guardar = true) {
  if (guardar) ultimo = txt;
  $('instr').textContent = txt;
  const mi = ++idVoz; hablando = true;
  try { await TextToSpeech.stop(); } catch (e) {}
  try { await TextToSpeech.speak({ text: txt, lang: 'es-ES', rate: 1.0, volume: 1.0, category: 'playback' }); } catch (e) {}
  if (mi === idVoz) hablando = false;
}
const fmt = m => m < 1000 ? Math.max(10, Math.round(m / 10) * 10) + ' metros'
  : (m / 1000).toFixed(1).replace('.', ',') + ' kilómetros';
const R = Math.PI / 180;
function dist(a, b) {
  const dLa = (b[0] - a[0]) * R, dLo = (b[1] - a[1]) * R;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * R) * Math.cos(b[0] * R) * Math.sin(dLo / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}
function rumbo(a, b) {
  const dl = (b[1] - a[1]) * R;
  const y = Math.sin(dl) * Math.cos(b[0] * R);
  const x = Math.cos(a[0] * R) * Math.sin(b[0] * R) - Math.sin(a[0] * R) * Math.cos(b[0] * R) * Math.cos(dl);
  return (Math.atan2(y, x) / R + 360) % 360;
}
const CARD = ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'];
const card = b => CARD[Math.round(b / 45) % 8];
function dirTexto(b) {            // relativo a hacia dónde camina, o punto cardinal si no se sabe
  if (rumboUsuario == null) return 'al ' + card(b);
  const rel = (b - rumboUsuario + 360) % 360;
  return rel < 30 || rel > 330 ? 'al frente' : rel < 150 ? 'a tu derecha' : rel < 210 ? 'detrás de ti' : 'a tu izquierda';
}
function beep() {
  try {
    const c = new (window.AudioContext || window.webkitAudioContext)(), o = c.createOscillator();
    o.frequency.value = 880; o.connect(c.destination); o.start();
    setTimeout(() => { o.stop(); c.close(); }, 150);
  } catch (e) {}
  navigator.vibrate && navigator.vibrate(150);
}
async function overpass(q) {
  const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q) });
  return r.json();
}

/* ---------- Mapa ---------- */
const mapa = L.map('mapa', { zoomControl: false }).setView([0, 0], 2);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(mapa);
const yo = L.circleMarker([0, 0], { radius: 9, color: '#0f1b2d', weight: 3, fillColor: '#ffd400', fillOpacity: 1 }).addTo(mapa);

/* ---------- GPS ---------- */
async function iniciarGPS() {
  try { await Geolocation.requestPermissions(); } catch (e) {}
  try {
    await Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: 1000 }, (p, err) => {
      if (err || !p) return;
      if (p.coords.accuracy > 60 && pos) return;              // ignora lecturas muy imprecisas
      const primera = !pos;
      pos = [p.coords.latitude, p.coords.longitude];
      const h = p.coords.heading, v = p.coords.speed;
      rumboUsuario = (typeof h === 'number' && !isNaN(h) && v > 0.7) ? h : rumboUsuario;
      yo.setLatLng(pos);
      if (primera) mapa.setView(pos, 17);
      if (activa) seguir(p.coords.accuracy);
    });
  } catch (e) { decir('No puedo obtener tu ubicación. Activa el GPS y da el permiso de ubicación.'); }
}

/* ---------- Instrucciones de ruta ---------- */
function txt(s) {
  const m = s.maneuver, n = s.name ? ' en ' + s.name : '';
  const M = { left: 'a la izquierda', right: 'a la derecha', 'slight left': 'ligeramente a la izquierda',
    'slight right': 'ligeramente a la derecha', 'sharp left': 'muy cerrado a la izquierda',
    'sharp right': 'muy cerrado a la derecha' }[m.modifier] || '';
  switch (m.type) {
    case 'depart': return 'Empieza a caminar' + (s.rumbo != null ? ' hacia el ' + card(s.rumbo) : '') + (s.name ? ' por ' + s.name : '');
    case 'arrive': return 'Has llegado a tu destino';
    case 'roundabout': case 'rotary': return 'Entra en la rotonda y toma la salida ' + (m.exit || '');
    case 'continue': case 'new name': return 'Sigue recto' + (s.name ? ' por ' + s.name : '');
    default:
      if (m.modifier === 'uturn') return 'Da la vuelta';
      if (m.modifier === 'straight' || !M) return 'Sigue recto' + n;
      return 'Gira ' + M + n;
  }
}

/* ---------- Buscar destino ---------- */
async function buscarLugar(dest) {
  try {   // Photon entiende negocios y lugares ("farmacia") y prioriza lo cercano
    const r = await (await fetch('https://photon.komoot.io/api/?limit=8&lat=' + pos[0] + '&lon=' + pos[1] + '&q=' + encodeURIComponent(dest))).json();
    const c = (r.features || []).map(f => ({ lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0],
      nombre: f.properties.name || dest, calle: f.properties.street || '' }))
      .map(x => ({ ...x, d: dist(pos, [x.lat, x.lon]) })).filter(x => x.d < 30000).sort((a, b) => a.d - b.d);
    if (c.length) return c[0];
  } catch (e) {}
  const q = new URLSearchParams({ q: dest, format: 'json', limit: 1, 'accept-language': 'es',
    viewbox: [pos[1] - .3, pos[0] + .3, pos[1] + .3, pos[0] - .3].join(',') });
  const r = await (await fetch('https://nominatim.openstreetmap.org/search?' + q)).json();
  if (!r.length) return null;
  return { lat: +r[0].lat, lon: +r[0].lon, nombre: dest, calle: '', d: dist(pos, [+r[0].lat, +r[0].lon]) };
}
async function irA(dest) {
  if (!pos) { decir('Aún no tengo tu ubicación. Espera unos segundos.'); return; }
  decir('Buscando ' + dest);
  try {
    const lugar = await buscarLugar(dest);
    if (!lugar) { decir('No encontré ' + dest + '. Prueba con otro nombre o di la calle.'); return; }
    destino = [lugar.lat, lugar.lon];
    await trazar(true, 'Te llevo a ' + lugar.nombre + (lugar.calle ? ', en ' + lugar.calle : '') + '. ');
  } catch (e) { decir('No pude buscar el destino. Revisa tu conexión a internet.'); }
}
async function trazar(inicio, prefijo = '') {
  const u = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot/' + pos[1] + ',' + pos[0] + ';' +
    destino[1] + ',' + destino[0] + '?steps=true&overview=full&geometries=geojson';
  const r = await (await fetch(u)).json();
  if (!r.routes || !r.routes.length) { decir('No encontré una ruta a pie hasta ese lugar.'); return; }
  const ru = r.routes[0];
  pasos = ru.legs[0].steps; coords = ru.geometry.coordinates;
  const k = Math.min(6, coords.length - 1);
  pasos[0].rumbo = rumbo([coords[0][1], coords[0][0]], [coords[k][1], coords[k][0]]);
  t = 1; previo = -1; lejos = 0; activa = true; cruces = [];
  if (lineaRuta) mapa.removeLayer(lineaRuta);
  lineaRuta = L.polyline(coords.map(c => [c[1], c[0]]), { color: '#ffd400', weight: 8 }).addTo(mapa);
  mapa.fitBounds(lineaRuta.getBounds(), { padding: [30, 30] });
  const sig = pasos[1] ? '. En ' + fmt(pasos[0].distance) + ', ' + txt(pasos[1]).toLowerCase() : '';
  decir(prefijo + (inicio ? 'Ruta de ' + fmt(ru.distance) + ', unos ' + Math.max(1, Math.round(ru.duration / 60)) + ' minutos a pie. ' : '') + txt(pasos[0]) + sig);
  cargarCruces().catch(() => {});
}
/* Cruces de calle de la ruta (datos de OpenStreetMap): avisa si hay semáforo o no */
async function cargarCruces() {
  const la = coords.map(c => c[1]), lo = coords.map(c => c[0]);
  const s = Math.min(...la) - .0003, n = Math.max(...la) + .0003, w = Math.min(...lo) - .0003, e = Math.max(...lo) + .0003;
  if (n - s > 0.1 || e - w > 0.1) return;
  const j = await overpass('[out:json][timeout:20];(node["highway"="crossing"](' + [s, w, n, e] + ');node["highway"="traffic_signals"](' + [s, w, n, e] + '););out;');
  const sem = j.elements.filter(x => x.tags && x.tags.highway === 'traffic_signals');
  const lista = [];
  for (const x of j.elements) {
    if (!x.tags || x.tags.highway !== 'crossing') continue;
    const p = [x.lat, x.lon];
    if (!coords.some(c => dist(p, [c[1], c[0]]) < 15)) continue;
    if (lista.some(y => dist(p, y.p) < 25)) continue;
    lista.push({ p, semaforo: x.tags.crossing === 'traffic_signals' || !!x.tags.crossing_signals ||
      sem.some(z => dist(p, [z.lat, z.lon]) < 15), dicho: false });
  }
  cruces = lista;
}
async function recalcular() {
  recalc = true; decir('Te saliste de la ruta. Recalculando.');
  try { await trazar(false); } catch (e) { decir('No pude recalcular. Revisa tu conexión.'); }
  recalc = false;
}
function seguir(precision = 20) {
  if (recalc || !pasos.length) return;
  let min = Infinity;
  for (const c of coords) { const d = dist(pos, [c[1], c[0]]); if (d < min) min = d; }
  if (min > Math.max(45, precision * 1.5)) { if (++lejos >= 3) { lejos = 0; recalcular(); return; } } else lejos = 0;
  const s = pasos[t], m = s.maneuver.location, d = dist(pos, [m[1], m[0]]), fin = s.maneuver.type === 'arrive';
  if (d < 20 || (fin && d < 25)) {
    if (fin) { decir('Has llegado a tu destino.'); activa = false; return; }
    const sig = pasos[t + 1] ? '. Sigue ' + fmt(s.distance) + ' y luego ' + txt(pasos[t + 1]).toLowerCase() : '';
    decir(txt(s) + sig); t++; return;
  }
  if (d < 80 && previo !== t) {
    previo = t;
    decir(fin ? 'Tu destino está a ' + fmt(d) : 'En ' + fmt(d) + ', ' + txt(s).toLowerCase());
    return;
  }
  for (const c of cruces) {
    const dc = dist(pos, c.p);
    if (!c.dicho && dc < 35) {
      c.dicho = true;
      decir('Cruce de calle en ' + fmt(dc) + '. ' + (c.semaforo ? 'Tiene semáforo. Espera la luz verde y escucha el tráfico.' : 'No hay semáforo. Detente, escucha el tráfico y cruza solo cuando no se oigan autos.'), false);
      return;
    }
  }
}
function cancelar() {
  activa = false; pasos = []; coords = []; cruces = [];
  if (lineaRuta) { mapa.removeLayer(lineaRuta); lineaRuta = null; }
  decir('Navegación cancelada.');
}

/* ---------- Dónde estoy + puntos de referencia ---------- */
async function referencias() {
  const [la, lo] = pos, a = '(around:150,' + la + ',' + lo + ')';
  const j = await overpass('[out:json][timeout:15];(node' + a + '["name"]["amenity"];node' + a + '["name"]["shop"];node' + a +
    '["name"]["tourism"];node' + a + '["name"]["public_transport"];way' + a + '["name"]["amenity"];way(around:35,' + la + ',' + lo + ')["highway"]["name"];);out center tags 80;');
  const calles = new Set(), vistos = new Set(), lug = [];
  for (const e of j.elements) {
    const tg = e.tags || {};
    if (tg.highway) { calles.add(tg.name); continue; }
    const c = e.center || { lat: e.lat, lon: e.lon };
    if (c.lat == null || vistos.has(tg.name)) continue;
    vistos.add(tg.name);
    lug.push({ n: tg.name, d: dist(pos, [c.lat, c.lon]), b: rumbo(pos, [c.lat, c.lon]) });
  }
  lug.sort((x, y) => x.d - y.d);
  let s = '';
  if (calles.size >= 2) s += 'Estás cerca del cruce de ' + [...calles].slice(0, 3).join(' con ') + '. ';
  const top = lug.slice(0, 4).map(x => 'a ' + fmt(x.d) + ' ' + dirTexto(x.b) + ', ' + x.n);
  if (top.length) s += 'Puntos de referencia: ' + top.join('. ') + '.';
  return s;
}
async function donde() {
  if (!pos) return decir('Aún no tengo tu ubicación.');
  let dir = '', ref = '';
  try {
    const r = await (await fetch('https://nominatim.openstreetmap.org/reverse?format=json&zoom=18&addressdetails=1&accept-language=es&lat=' + pos[0] + '&lon=' + pos[1])).json();
    const a = r.address || {}, calle = a.road || a.pedestrian || a.footway || a.path || '';
    const barrio = a.suburb || a.neighbourhood || a.city_district || '', ciudad = a.city || a.town || a.village || '';
    dir = (calle ? 'Estás en ' + calle + (a.house_number ? ' número ' + a.house_number : '') : 'Estás cerca de ' + r.display_name.split(',').slice(0, 2).join(','))
      + (barrio ? ', barrio ' + barrio : '') + (ciudad ? ', ' + ciudad : '') + '.';
  } catch (e) {}
  try { ref = await referencias(); } catch (e) {}
  if (!dir && !ref) return decir('No pude saber dónde estás. Revisa tu conexión.');
  decir(dir + ' ' + ref);
}

/* ---------- Visión con la cámara trasera ---------- */
const video = $('cam');
const TRAD = { person: 'persona', bicycle: 'bicicleta', car: 'auto', motorcycle: 'moto', bus: 'autobús', truck: 'camión',
  'traffic light': 'semáforo', 'stop sign': 'señal de alto', 'fire hydrant': 'hidrante', 'parking meter': 'parquímetro',
  bench: 'banca', dog: 'perro', chair: 'silla', 'potted plant': 'maceta', suitcase: 'maleta' };
const VEH = new Set(['car', 'bus', 'truck', 'motorcycle', 'bicycle']);
const PEQ = new Set(['traffic light', 'stop sign']);
let modelo = null, visionOn = true, ultimaLista = [], previosVistos = new Set(), anunciado = {};
const lienzo = document.createElement('canvas');

function colorSemaforo(x, y, w, h) {
  try {
    lienzo.width = Math.max(1, Math.round(w)); lienzo.height = Math.max(1, Math.round(h));
    const g = lienzo.getContext('2d', { willReadFrequently: true });
    g.drawImage(video, x, y, w, h, 0, 0, lienzo.width, lienzo.height);
    const d = g.getImageData(0, 0, lienzo.width, lienzo.height).data;
    let rojo = 0, verde = 0, amar = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], gg = d[i + 1], b = d[i + 2], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
      if (mx < 150 || mx - mn < 90) continue;
      if (r === mx && gg > 150 && b < 120) amar++;
      else if (r === mx && gg < 110) rojo++;
      else if (gg === mx && r < 150) verde++;
    }
    const mejor = Math.max(rojo, verde, amar);
    if (mejor < 4) return '';
    return mejor === rojo ? 'en rojo' : mejor === verde ? 'en verde' : 'en amarillo';
  } catch (e) { return ''; }
}
function analizar(preds) {
  const W = video.videoWidth, H = video.videoHeight, out = [];
  for (const p of preds) {
    if (!TRAD[p.class]) continue;
    const [x, y, bw, bh] = p.bbox, area = (bw * bh) / (W * H);
    const min = PEQ.has(p.class) ? 0.004 : VEH.has(p.class) ? 0.04 : 0.03;
    if (area < min) continue;
    const nivel = area > 0.25 ? 2 : area > 0.08 ? 1 : 0, texto = ['', 'cerca', 'muy cerca'][nivel];
    const cx = (x + bw / 2) / W, zona = cx < 0.35 ? 'a la izquierda' : cx > 0.65 ? 'a la derecha' : 'al frente';
    const color = p.class === 'traffic light' ? colorSemaforo(x, y, bw, bh) : '';
    const f = (TRAD[p.class] + ' ' + color + ' ' + texto + ' ' + zona).replace(/\s+/g, ' ').trim();
    out.push({ nombre: p.class, zona, nivel, color, veh: VEH.has(p.class), frase: (nivel === 2 ? 'Cuidado, ' : '') + f });
  }
  out.sort((a, b) => b.nivel - a.nivel || b.veh - a.veh);
  return out;
}
function procesarVision(preds) {
  const lista = analizar(preds);
  ultimaLista = lista;
  const ahora = Date.now(), vistos = new Set(), nuevos = [];
  for (const a of lista) {
    const k = [a.nombre, a.zona, a.nivel, a.color].join('|');
    vistos.add(k);
    if (!previosVistos.has(k)) continue;                    // debe verse en dos lecturas seguidas
    if (ahora - (anunciado[k] || 0) < 6000) continue;
    anunciado[k] = ahora; nuevos.push(a);
  }
  previosVistos = vistos;
  if (!nuevos.length) return;
  const urgente = nuevos.some(a => a.nivel === 2 && (a.veh || a.nombre === 'person'));
  if (hablando && !urgente) return;                         // no pisa la navegación salvo peligro cercano
  if (urgente) navigator.vibrate && navigator.vibrate([200, 100, 200]);
  decir(nuevos.slice(0, 3).map(a => a.frase).join('. '), false);
}
async function bucleVision() {
  for (;;) {
    try {
      if (modelo && visionOn && !escuchando && video.readyState >= 2 && video.videoWidth) {
        procesarVision(await modelo.detect(video, 12, 0.5));
      }
    } catch (e) {}
    await new Promise(r => setTimeout(r, 450));
  }
}
let flujoCamara = null, bucleVisionIniciado = false, iniciandoVision = false;
async function iniciarVision() {
  if (iniciandoVision || flujoCamara) return;
  iniciandoVision = true;
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('getUserMedia no está disponible en este WebView');
    }
    $('estado').textContent = 'Solicitando permiso de cámara…';
    flujoCamara = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false
    });
    video.srcObject = flujoCamara;
    await video.play();
    $('estado').textContent = 'Cámara activa · Cargando visión…';
    modelo = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
    $('estado').textContent = 'Listo · Visión activa';
    if (!bucleVisionIniciado) { bucleVisionIniciado = true; bucleVision(); }
  } catch (e) {
    flujoCamara = null;
    const nombre = e && e.name ? e.name : '';
    $('estado').textContent = nombre === 'NotAllowedError' || nombre === 'PermissionDeniedError'
      ? 'Permiso de cámara denegado' : 'Cámara no disponible';
    decir(nombre === 'NotAllowedError' || nombre === 'PermissionDeniedError'
      ? 'No se concedió el permiso de cámara. Revisa el permiso de NOVA en los ajustes del teléfono e inténtalo otra vez.'
      : 'No pude iniciar la cámara. La navegación GPS sigue disponible. Toca Visión para volver a intentarlo.', false);
    console.warn('Error al iniciar cámara:', e);
  } finally { iniciandoVision = false; }
}
function resumenVision() {
  return ultimaLista.length ? 'Veo: ' + ultimaLista.slice(0, 5).map(a => a.frase.replace('Cuidado, ', '')).join(', ') + '.' : '';
}
async function describirEscena() {
  const lista = resumenVision();
  if (!store.get('groq') || !video.videoWidth) return decir(lista || 'No veo nada importante delante de ti.');
  try {
    lienzo.width = 512; lienzo.height = Math.round(512 * video.videoHeight / video.videoWidth);
    lienzo.getContext('2d').drawImage(video, 0, 0, lienzo.width, lienzo.height);
    const img = lienzo.toDataURL('image/jpeg', 0.7);
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + store.get('groq') },
      body: JSON.stringify({ model: MODELO_VISION, max_tokens: 200, messages: [
        { role: 'system', content: 'Eres NOVA, asistente de una persona ciega que camina. Describe en español, en 3 frases cortas: obstáculos, calle o cruce, semáforos, personas y vehículos, y dónde están (izquierda, frente, derecha). No inventes lo que no se ve.' },
        { role: 'user', content: [{ type: 'text', text: '¿Qué hay delante de mí?' }, { type: 'image_url', image_url: { url: img } }] }] }) });
    const j = await r.json();
    decir(j.choices[0].message.content);
  } catch (e) { decir(lista || 'No pude analizar la imagen.'); }
}

/* ---------- Entender al usuario ---------- */
function reglas(s) {
  const x = s.toLowerCase();
  if (/qu[eé] hay (delante|enfrente|al frente)|qu[eé] ves|qu[eé] tengo delante|describe/.test(x)) return { accion: 'delante' };
  if (/d[oó]nde estoy|mi direcci[oó]n|direcci[oó]n exacta|puntos? de referencia|referencias/.test(x)) return { accion: 'donde' };
  if (/repite|otra vez|qu[eé] dijiste/.test(x)) return { accion: 'repetir' };
  if (/cancela|det[eé]n|para la ruta/.test(x)) return { accion: 'cancelar' };
  const m = x.match(/(?:ll[eé]vame|quiero ir|ir|c[oó]mo llego|navega|ruta)\s+(?:a la|al|a el|a los|a las|a|hacia|hasta)\s+(.+)/);
  if (m) return { accion: 'ir', destino: m[1].trim() };
  return { accion: 'charla' };
}
async function consultaIA(s) {
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + store.get('groq') },
    body: JSON.stringify({ model: 'llama-3.3-70b-versatile', temperature: 0, response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: 'Eres NOVA, asistente de navegación a pie para una persona con discapacidad visual. Responde SOLO JSON: {"accion":"ir|donde|delante|repetir|cancelar|charla","destino":"lugar o null","respuesta":"frase corta en español, clara y sin símbolos"}. "ir": pide llegar a un lugar. "donde": pregunta su ubicación, dirección o puntos de referencia. "delante": pregunta qué hay delante o qué ve la cámara.' },
        { role: 'user', content: s }] }) });
  const j = await r.json();
  return JSON.parse(j.choices[0].message.content);
}
async function procesar(s) {
  $('estado').textContent = 'Dijiste: ' + s;
  let o = null;
  if (store.get('groq')) o = await consultaIA(s).catch(() => null);
  if (!o) o = reglas(s);
  if (o.accion === 'ir' && o.destino) return irA(o.destino);
  if (o.accion === 'donde') return donde();
  if (o.accion === 'delante') return describirEscena();
  if (o.accion === 'repetir') return decir(ultimo || 'No hay nada que repetir.', false);
  if (o.accion === 'cancelar') return cancelar();
  decir(o.respuesta || 'No te entendí. Puedes decir: llévame a, dónde estoy, qué hay delante, repite o cancela.', false);
}

/* ---------- Micrófono ---------- */
function marcarHablar(on) {
  $('hablar').classList.toggle('on', on);
  $('hablar').textContent = on ? 'Te escucho…' : 'Toca para hablar';
}
async function escuchar() {
  if (escuchando) return;
  escuchando = true;
  try {
    try { await TextToSpeech.stop(); } catch (e) {}
    const p = await SpeechRecognition.requestPermissions();
    if (p.speechRecognition && p.speechRecognition !== 'granted') { decir('Necesito permiso para usar el micrófono.'); return; }
    beep();
    await new Promise(r => setTimeout(r, 300));
    marcarHablar(true);
    const r = await SpeechRecognition.start({ language: 'es-ES', maxResults: 1, partialResults: false, popup: false });
    const s = r && r.matches && r.matches[0];
    if (s) await procesar(s); else decir('No te escuché. Presiona el botón y habla otra vez.', false);
  } catch (e) {
    decir('No te escuché bien. Presiona el botón y habla otra vez.', false);
  } finally { escuchando = false; marcarHablar(false); }
}

/* ---------- Botones: lentes (multimedia) y D1 Mini (BLE, opcional) ---------- */
function estadoBoton(x) { $('botonEstado').textContent = 'Botón: ' + x; }
async function conectarBoton(vincular = false) {
  if (conectando) return;
  conectando = true;
  let id = store.get('boton');
  try {
    await BleClient.initialize({ androidNeverForLocation: true });
    if (!id || vincular) {
      if (!vincular) { estadoBoton('sin vincular'); return; }
      const d = await BleClient.requestDevice({ services: [SERVICE] });
      id = d.deviceId; store.set('boton', id);
    }
    estadoBoton('conectando…');
    await BleClient.connect(id, () => { estadoBoton('desconectado'); setTimeout(() => conectarBoton(), 3000); });
    await BleClient.startNotifications(id, SERVICE, CHAR, v => { if (v.getUint8(0) === 1) escuchar(); });
    estadoBoton('conectado');
  } catch (e) {
    estadoBoton('error al conectar');
    if (id && !vincular) setTimeout(() => conectarBoton(), 5000);
  } finally { conectando = false; }
}
async function iniciarBotonLentes() {
  try { await BotonMedia.addListener('boton', () => escuchar()); await BotonMedia.iniciar(); } catch (e) {}
}

/* ---------- Interfaz ---------- */
$('groq').value = store.get('groq');
$('groq').addEventListener('change', e => store.set('groq', e.target.value.trim()));
$('hablar').onclick = escuchar;
$('repetir').onclick = () => decir(ultimo || 'No hay nada que repetir.', false);
$('cancelar').onclick = cancelar;
$('vincular').onclick = () => conectarBoton(true);
$('vision').onclick = async () => {
  if (!flujoCamara) {
    visionOn = true;
    $('vision').textContent = 'Visión: sí';
    await iniciarVision();
    return;
  }
  visionOn = !visionOn;
  $('vision').textContent = 'Visión: ' + (visionOn ? 'sí' : 'no');
  decir(visionOn ? 'Visión activada.' : 'Visión desactivada.', false);
};

(async function iniciar() {
  try { await KeepAwake.keepAwake(); } catch (e) {}
  $('estado').textContent = 'Listo';
  decir('Hola, soy Nova. Presiona el botón de tus lentes y dime a dónde quieres ir.');
  iniciarGPS();
  iniciarBotonLentes();
  conectarBoton();
  iniciarVision();
})();
