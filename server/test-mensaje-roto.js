// Regresión: una excepción procesando UN mensaje no puede tumbar el proceso
// entero (y expulsar a todas las salas de golpe). El servidor se arranca EN
// este mismo proceso, se inyecta una bomba en Sala.prototype.posicion —como
// lo haría cualquier bug futuro dentro del handler de mensajes— y se
// comprueba que el MMO sigue vivo y atendiendo después del estallido.
'use strict';

const WebSocket = require('./node_modules/ws');
const P = require('./protocolo');
const { Sala } = require('./sala');

const PUERTO = 8127; // 8123/8124 los usan los otros arneses
process.argv[2] = String(PUERTO); // server.js lee el puerto de argv al cargar
require('./server');

const fallos = [];
function ok(cond, msg) {
  console.log((cond ? 'PASS ' : 'FAIL ') + msg);
  if (!cond) fallos.push(msg);
}

// la bomba: el primer informe de posición explota dentro del handler
const posicionReal = Sala.prototype.posicion;
Sala.prototype.posicion = function () { throw new Error('bomba de pruebas'); };

// el estallido debe quedar LOGUEADO (no propagarse ni pasar en silencio)
const errorReal = console.error;
let bombaLogueada = false;
console.error = (...args) => {
  if (args.some((a) => String(a).includes('bomba de pruebas'))) { bombaLogueada = true; return; }
  errorReal(...args);
};

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  await espera(400); // que el listen levante

  const buzon = [];
  const ws = new WebSocket(`ws://127.0.0.1:${PUERTO}/ws`);
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  ws.on('message', (raw) => buzon.push(JSON.parse(raw.toString())));
  const esperaMsg = (pred, ms = 4000) => new Promise((res, rej) => {
    const t0 = Date.now();
    const mira = () => {
      const m = buzon.find(pred);
      if (m) return res(m);
      if (Date.now() - t0 > ms) return rej(new Error('timeout esperando mensaje'));
      setTimeout(mira, 40);
    };
    mira();
  });

  ws.send(JSON.stringify({ t: 'hola', nombre: 'Bombero', token: 'arnes-bomba', v: P.VERSION }));
  const bienv = await esperaMsg((m) => m.t === 'bienvenida');
  ok(!!bienv, 'el cliente entra al MMO');

  // el mensaje que estalla dentro del handler
  ws.send(JSON.stringify({ t: 'p', x: bienv.x, y: bienv.y, rot: 0, sec: 0 }));
  await espera(300);
  ok(bombaLogueada, 'la excepción se loguea en vez de propagarse');

  // el proceso sigue vivo y el socket sigue atendiendo
  ws.send(JSON.stringify({ t: 'ping', ts: 777 }));
  const pong = await esperaMsg((m) => m.t === 'pong' && m.ts === 777);
  ok(!!pong, 'el servidor sobrevive al estallido y responde al ping');

  // desactivada la bomba, el flujo normal sigue funcionando
  Sala.prototype.posicion = posicionReal;
  ws.send(JSON.stringify({ t: 'p', x: bienv.x, y: bienv.y, rot: 1, sec: 0 }));
  const pos = await esperaMsg((m) => m.t === 'pos' && (m.j || []).some(([id]) => id === bienv.id));
  ok(!!pos, 'los informes de posición vuelven a procesarse con normalidad');

  ws.close();
  console.log(fallos.length ? `\n✗ ${fallos.length} fallos` : '\n✓ TODO OK');
  process.exit(fallos.length ? 1 : 0);
})().catch((e) => {
  console.log('FAIL ' + e.message);
  console.log(fallos.length ? `\n✗ fallos previos: ${fallos.length}` : '');
  process.exit(1);
});
