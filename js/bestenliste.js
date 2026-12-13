'use strict';
/* Bestenliste - Client fuer die Spiele der Swimming-Lions-Sammlung.
 *
 * Einbinden (Kopie liegt in jedem Spiel, kein Fremdserver beim Laden):
 *   <script src="bestenliste.js"></script>
 *   Bestenliste.start({
 *     spiel: 'schanzenloewe',                // Schluessel aus katalog.js
 *     daten: () => ({ skill: { sterne: 12 }, fort: { wert: 40, text: '12/30 Sterne' } }),   // aktueller Stand, bei jeder Meldung neu gelesen
 *     knopf: 'ul'                            // Ecke fuer den Pokal-Knopf: ul | ur | ol | or | aus
 *   });
 *   Bestenliste.melde({ skill: { endlos: 1234 } });   // sofort melden (z. B. nach einem Rekord)
 *   Bestenliste.oeffne();                              // Fenster mit den Tabellen oeffnen (eigener Menue-Knopf)
 *
 * Gemeldet wird nur, wenn der Spieler einen Namen hat. Spielzeit zaehlt nur, wenn der Tab sichtbar ist
 * und in den letzten 45 Sekunden etwas gedrueckt/bewegt wurde. Der Server nimmt nur bessere Werte an,
 * deshalb darf "daten" jedes Mal den kompletten Spielstand liefern (so werden alte Scores nachgetragen).
 */
(function () {
  let BL_URL = 'https://bestenliste.onrender.com';
  try { BL_URL = localStorage.getItem('bl.url') || BL_URL; } catch (_) { /* Entwicklung: bl.url zeigt auf einen lokalen Dienst */ }
  const SAMMLUNG_URL = 'https://spielesammlung.vercel.app/';
  // Wird beim Laden dieses Skripts gemerkt, bevor ein Spiel das Ticket aus der Adresse entfernt
  const OLYMPIA = /[?&]olymp=/.test(location.search);
  const LS_TOKEN = 'bl.token', LS_NAME = 'bl.name', LS_SPAETER = 'bl.spaeter';
  const FLUSH_MS = 60_000, AKTIV_MS = 45_000;

  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* privat */ } },
    del(k) { try { localStorage.removeItem(k); } catch (_) { /* privat */ } }
  };

  let cfg = null, token = ls.get(LS_TOKEN) || '', name = ls.get(LS_NAME) || '';
  let akku = 0, letzteEingabe = Date.now(), zuletztGesendet = '', katalog = null, flushLaeuft = false;
  const wartend = { skill: {}, fort: null };
  let ui = null;

  // ------------------------------------------------------------ Netz
  async function post(pfad, body, timeout) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), timeout || 70_000);
    try {
      const r = await fetch(BL_URL + pfad, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body), signal: ac.signal, keepalive: JSON.stringify(body).length < 60_000 });
      let j = {}; try { j = await r.json(); } catch (_) { /* leer */ }
      return Object.assign({ status: r.status }, j);
    } catch (e) { return { status: 0, fehler: 'Keine Verbindung.' }; }
    finally { clearTimeout(t); }
  }
  async function hol(pfad) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 70_000);
    try { const r = await fetch(BL_URL + pfad, { signal: ac.signal }); return r.ok ? await r.json() : null; } catch (_) { return null; } finally { clearTimeout(t); }
  }

  // ------------------------------------------------------------ Aktivitaet / Spielzeit
  function aktiv() { letzteEingabe = Date.now(); }
  ['pointerdown', 'keydown', 'touchstart', 'wheel', 'mousedown'].forEach(e => addEventListener(e, aktiv, { passive: true, capture: true }));
  let letzteBewegung = 0;
  addEventListener('pointermove', () => { const j = Date.now(); if (j - letzteBewegung > 1000) { letzteBewegung = j; aktiv(); } }, { passive: true, capture: true });
  function gamepadAktiv() {
    try {
      for (const g of (navigator.getGamepads ? navigator.getGamepads() : [])) {
        if (!g) continue;
        if (g.buttons.some(b => b.pressed) || g.axes.some(a => Math.abs(a) > 0.4)) return true;
      }
    } catch (_) { /* egal */ }
    return false;
  }
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (gamepadAktiv()) aktiv();
    if (Date.now() - letzteEingabe < AKTIV_MS) akku++;
  }, 1000);

  // ------------------------------------------------------------ Melden
  function nutzlast() {
    let d = {};
    try { d = (cfg && cfg.daten && cfg.daten()) || {}; } catch (_) { d = {}; }
    const alle = Object.assign({}, d.skill || {}, wartend.skill), skill = {};
    for (const k in alle) if (Number(alle[k]) > 0) skill[k] = alle[k];   // 0 heisst "noch nie gespielt"
    return { skill, fort: d.fort || wartend.fort || undefined };
  }
  function bauen(dt) {
    const n = nutzlast();
    return { token, spiel: cfg.spiel, dt, skill: n.skill, fort: n.fort };
  }
  async function flush(grund) {
    if (!cfg || !token || flushLaeuft) return;
    const dt = Math.min(akku, 300);
    const b = bauen(dt);
    const sig = JSON.stringify([b.skill, b.fort]);
    if (!dt && sig === zuletztGesendet) return;
    flushLaeuft = true; akku -= dt;
    const r = await post('/api/meldung', b);
    flushLaeuft = false;
    if (r.status === 200) { zuletztGesendet = sig; wartend.skill = {}; wartend.fort = null; }
    else if (r.status === 404) { token = ''; name = ''; ls.del(LS_TOKEN); ls.del(LS_NAME); aktualisiereKnopf(); }
    else akku = Math.min(akku + dt, 900);
    if (ui && ui.offen) ladeTabellen();
  }
  function beacon() {
    if (!cfg || !token) return;
    const dt = Math.min(akku, 300);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(BL_URL + '/api/meldung', new Blob([JSON.stringify(bauen(dt))], { type: 'text/plain' }))) akku -= dt;
    } catch (_) { /* egal */ }
  }
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') beacon(); });
  addEventListener('pagehide', beacon);

  // ------------------------------------------------------------ Formatieren
  const fmtZahl = n => Math.round(n).toLocaleString('de-DE');
  function fmtZeitSek(s) {
    const m = Math.floor(s / 60), r = s - m * 60;
    return m + ':' + (r < 10 ? '0' : '') + r.toFixed(2);
  }
  function fmtWert(w, einheit) {
    switch (einheit) {
      case 's': return fmtZeitSek(w);
      case 'm': return fmtZahl(w) + ' m';
      case 'km': return w < 1 ? fmtZahl(w * 1000) + ' m' : (w < 10 ? String(Math.round(w * 10) / 10).replace('.', ',') : fmtZahl(w)) + ' km';
      case '$': return '$' + fmtZahl(w);
      case '%': return Math.round(w) + ' %';
      default: return Number.isInteger(w) ? fmtZahl(w) : String(Math.round(w * 10) / 10).replace('.', ',');
    }
  }
  function fmtDauer(s) {
    if (s < 60) return s + ' s';
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return h ? h + ' h ' + m + ' min' : m + ' min';
  }

  // ------------------------------------------------------------ Oberflaeche
  const CSS = `
.bl-k{position:fixed;z-index:9000;width:38px;height:38px;border-radius:50%;border:0;padding:0;font:20px/38px system-ui,sans-serif;text-align:center;color:#fff;background:rgba(20,28,44,.55);opacity:.55;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
.bl-k:hover,.bl-k:focus-visible{opacity:1}
.bl-k.ul{left:calc(8px + env(safe-area-inset-left,0px));bottom:calc(8px + env(safe-area-inset-bottom,0px))}
.bl-k.ur{right:calc(8px + env(safe-area-inset-right,0px));bottom:calc(8px + env(safe-area-inset-bottom,0px))}
.bl-k.ol{left:calc(8px + env(safe-area-inset-left,0px));top:calc(8px + env(safe-area-inset-top,0px))}
.bl-k.or{right:calc(8px + env(safe-area-inset-right,0px));top:calc(8px + env(safe-area-inset-top,0px))}
.bl-h{position:fixed;inset:0;z-index:9100;display:grid;place-items:center;padding:12px;background:rgba(6,10,18,.72);font:15px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#eef2f6;-webkit-user-select:text;user-select:text}
.bl-f{width:100%;max-width:460px;max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);display:flex;flex-direction:column;background:#17202e;border:1px solid #2c3a50;border-radius:16px;box-shadow:0 18px 60px rgba(0,0,0,.55);overflow:hidden}
.bl-f header{display:flex;align-items:center;gap:8px;padding:14px 16px 8px}
.bl-f h2{margin:0;flex:1;font-size:1.1rem}
.bl-f .bl-x{border:0;background:none;color:#9fb0c6;font-size:22px;line-height:1;cursor:pointer;padding:4px 8px}
.bl-in{padding:0 16px 16px;overflow:auto;-webkit-overflow-scrolling:touch}
.bl-f p{margin:0 0 10px;color:#b8c6d8}
.bl-f input{width:100%;font:inherit;padding:10px 12px;border-radius:10px;border:1px solid #3a4b66;background:#0f1722;color:#fff;margin:4px 0 10px}
.bl-f button.bl-b{font:inherit;font-weight:700;padding:10px 16px;border-radius:10px;border:0;background:#f6c343;color:#241a00;cursor:pointer;margin:0 8px 8px 0}
.bl-f button.bl-b.zwei{background:#2a384e;color:#dbe6f4}
.bl-f .bl-fehler{color:#ff8f86;min-height:1.4em;margin:0 0 6px}
.bl-tabs{display:flex;gap:6px;margin:4px 0 10px;flex-wrap:wrap}
.bl-tabs button{font:inherit;font-weight:600;padding:6px 12px;border-radius:99px;border:1px solid #3a4b66;background:transparent;color:#b8c6d8;cursor:pointer}
.bl-tabs button.an{background:#f6c343;color:#241a00;border-color:#f6c343}
.bl-f select{font:inherit;width:100%;padding:8px 10px;margin:0 0 10px;border-radius:10px;border:1px solid #3a4b66;background:#0f1722;color:#fff}
.bl-t{width:100%;border-collapse:collapse}
.bl-t td{padding:7px 4px;border-top:1px solid #26344a}
.bl-t td:first-child{width:2.2em;color:#8fa2ba;font-variant-numeric:tabular-nums}
.bl-t td:last-child{text-align:right;font-variant-numeric:tabular-nums;font-weight:700;white-space:nowrap}
.bl-t tr.ich td{background:rgba(246,195,67,.16);color:#ffe49a}
.bl-leer{color:#8fa2ba;padding:16px 0;text-align:center}
.bl-profil{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 12px;margin:0 0 12px;background:#0f1722;border-radius:10px;color:#b8c6d8}
.bl-profil b{color:#fff}
.bl-profil a,.bl-link{color:#8fc1ff;cursor:pointer;text-decoration:underline;background:none;border:0;font:inherit;padding:0}
`;
  function el(tag, attrs, ...kinder) {
    const e = document.createElement(tag);
    for (const k in (attrs || {})) {
      if (k === 'class') e.className = attrs[k];
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    }
    for (const c of kinder.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(String(c)));
    return e;
  }
  function stileEinbauen() {
    if (document.getElementById('bl-css')) return;
    const s = el('style', { id: 'bl-css' }); s.textContent = CSS; document.head.append(s);
  }
  // Tastatureingaben im Fenster duerfen das Spiel nicht steuern
  function abschirmen(e) { for (const t of ['keydown', 'keyup', 'keypress']) e.addEventListener(t, ev => ev.stopPropagation()); }

  function fensterAuf(titel, inhalt, onZu) {
    fensterZu();
    stileEinbauen();
    const inn = el('div', { class: 'bl-in' }, inhalt);
    const f = el('div', { class: 'bl-f', role: 'dialog', 'aria-label': titel },
      el('header', null, el('h2', null, titel), el('button', { class: 'bl-x', 'aria-label': 'Schließen', onclick: () => fensterZu() }, '×')), inn);
    const h = el('div', { class: 'bl-h', onclick: e => { if (e.target === h) fensterZu(); } }, f);
    abschirmen(h);
    document.body.append(h);
    ui = { offen: true, h, inn, onZu, art: '' };
    return ui;
  }
  function fensterZu() {
    if (!ui || !ui.h) return;
    ui.h.remove(); const z = ui.onZu; ui = null; if (z) z();
  }

  // --- Name festlegen
  function nameFenster(info) {
    const eingabe = el('input', { type: 'text', maxlength: '16', placeholder: 'Dein Name', autocomplete: 'off', autocapitalize: 'words', value: name || (cfg && cfg.vorname) || '' });
    const fehler = el('p', { class: 'bl-fehler' });
    const codeEingabe = el('input', { type: 'text', placeholder: 'Profil-Code', autocomplete: 'off', style: 'display:none' });
    const ok = el('button', { class: 'bl-b' }, name ? 'Speichern' : 'Los geht\'s');
    ok.onclick = async () => {
      fehler.textContent = ''; ok.disabled = true; ok.textContent = 'Moment …';
      const r = await post('/api/profil', { token, name: eingabe.value });
      ok.disabled = false; ok.textContent = name ? 'Speichern' : 'Los geht\'s';
      if (r.status === 200) { token = r.token; name = r.name; ls.set(LS_TOKEN, token); ls.set(LS_NAME, name); ls.del(LS_SPAETER); aktualisiereKnopf(); fensterZu(); flush('neu'); if (cfg && cfg.profil) cfg.profil(name); }
      else fehler.textContent = r.fehler || 'Das hat nicht geklappt.';
    };
    eingabe.addEventListener('keydown', e => { if (e.key === 'Enter') ok.onclick(); });
    const spaeter = el('button', { class: 'bl-b zwei', onclick: () => { ls.set(LS_SPAETER, String(Date.now())); fensterZu(); } }, name ? 'Abbrechen' : 'Später');
    const codeAn = el('button', { class: 'bl-link', onclick: () => { codeEingabe.style.display = ''; codeBtn.style.display = ''; codeAn.style.display = 'none'; codeEingabe.focus(); } }, 'Ich habe schon einen Namen (Code eingeben)');
    const codeBtn = el('button', { class: 'bl-b zwei', style: 'display:none' }, 'Code prüfen');
    codeBtn.onclick = async () => {
      fehler.textContent = '';
      const r = await post('/api/anmelden', { token: codeEingabe.value.trim().toLowerCase() });
      if (r.status === 200) { token = r.token; name = r.name; ls.set(LS_TOKEN, token); ls.set(LS_NAME, name); ls.del(LS_SPAETER); aktualisiereKnopf(); fensterZu(); flush('code'); }
      else fehler.textContent = r.fehler || 'Das hat nicht geklappt.';
    };
    fensterAuf(name ? 'Name ändern' : '🏆 Dein Name für die Bestenlisten', [
      el('p', null, info || 'Ein Name pro Gerät. Damit stehst du in den Bestenlisten aller Spiele – mit Spielzeit, Punkten und Fortschritt. Deine bisherigen Rekorde werden automatisch eingetragen.'),
      eingabe, fehler, ok, spaeter, el('div', null, codeAn, codeEingabe, codeBtn)
    ]);
    setTimeout(() => eingabe.focus(), 50);
  }

  // --- Tabellen
  let aktTab = 'skill', aktKat = '';
  async function ladeTabellen() {
    if (!ui || ui.art !== 'tabellen' || !cfg) return;
    const [r, k] = await Promise.all([hol('/api/rangliste?spiel=' + encodeURIComponent(cfg.spiel)), katalog ? Promise.resolve(katalog) : hol('/api/katalog')]);
    if (k) katalog = k;
    if (!ui || ui.art !== 'tabellen') return;
    if (katalog && katalog.spiele[cfg.spiel]) ui.h.querySelector('h2').textContent = '🏆 Bestenliste · ' + katalog.spiele[cfg.spiel].name;
    zeichneTabellen(r, katalog && katalog.spiele[cfg.spiel]);
  }
  function zeichneTabellen(r, kat) {
    const box = ui.tab; box.textContent = '';
    if (!r || !kat) { box.append(el('p', { class: 'bl-leer' }, 'Die Bestenliste ist gerade nicht erreichbar. Versuch es gleich noch einmal.')); return; }
    const tabs = el('div', { class: 'bl-tabs' });
    [['skill', 'Punkte'], ['zeit', 'Spielzeit'], ['fort', 'Fortschritt']].forEach(([id, label]) =>
      tabs.append(el('button', { class: id === aktTab ? 'an' : '', onclick: () => { aktTab = id; zeichneTabellen(r, kat); } }, label)));
    box.append(tabs);
    let zeilen, fmt, titel = '';
    if (aktTab === 'zeit') { zeilen = r.zeit; fmt = z => fmtDauer(z.wert); }
    else if (aktTab === 'fort') { zeilen = r.fortschritt; fmt = z => Math.round(z.wert) + ' %' + (z.text ? ' · ' + z.text : ''); }
    else {
      if (!kat.skill.some(d => d.id === aktKat)) aktKat = (kat.skill.find(d => d.haupt) || kat.skill[0]).id;
      if (kat.skill.length > 1) {
        const sel = el('select', { onchange: e => { aktKat = e.target.value; zeichneTabellen(r, kat); } }, kat.skill.map(d => el('option', { value: d.id, selected: d.id === aktKat ? '' : null }, d.label)));
        box.append(sel);
      }
      const def = kat.skill.find(d => d.id === aktKat);
      zeilen = r.skill[aktKat] || []; fmt = z => fmtWert(z.wert, def.einheit); titel = def.label;
    }
    if (!zeilen.length) { box.append(el('div', { class: 'bl-leer' }, 'Noch keine Einträge – sei der Erste!')); return; }
    const t = el('table', { class: 'bl-t' });
    zeilen.slice(0, 20).forEach((z, i) => t.append(el('tr', { class: z.name === name ? 'ich' : '' }, el('td', null, i + 1), el('td', null, z.name), el('td', null, fmt(z)))));
    const ich = zeilen.findIndex(z => z.name === name);
    if (ich >= 20) t.append(el('tr', { class: 'ich' }, el('td', null, ich + 1), el('td', null, name), el('td', null, fmt(zeilen[ich]))));
    box.append(t);
  }
  function oeffne() {
    if (!cfg) return;
    if (!token) { nameFenster(); return; }
    const profil = el('div', { class: 'bl-profil' }, el('span', null, 'Du bist ', el('b', null, name)),
      el('button', { class: 'bl-link', onclick: () => nameFenster() }, 'Name ändern'),
      el('button', { class: 'bl-link', onclick: () => codeZeigen() }, 'Profil-Code'),
      el('a', { href: SAMMLUNG_URL + '#bestenlisten', target: '_blank', rel: 'noopener' }, 'Alle Spiele'));
    const box = el('div', null, el('p', { class: 'bl-leer' }, 'Lade … (beim ersten Mal kann der Server ein paar Sekunden zum Aufwachen brauchen)'));
    const f = fensterAuf('🏆 Bestenliste · ' + ((katalog && katalog.spiele[cfg.spiel] && katalog.spiele[cfg.spiel].name) || cfg.spiel), [profil, box]);
    f.art = 'tabellen'; f.tab = box;
    flush('offen').then(ladeTabellen);
    ladeTabellen();
  }
  function codeZeigen() {
    const feld = el('input', { type: 'text', readonly: '', value: token });
    feld.addEventListener('focus', () => feld.select());
    fensterAuf('Profil-Code', [
      el('p', null, 'Mit diesem Code übernimmst du deinen Namen auf einem anderen Gerät oder in einem Spiel, das du direkt geöffnet hast (statt über die Spielesammlung). Gib ihn niemandem weiter.'),
      feld, el('button', { class: 'bl-b', onclick: () => oeffne() }, 'Zurück')
    ]);
    setTimeout(() => feld.select(), 50);
  }

  // --- Knopf
  let knopf = null;
  function aktualisiereKnopf() { if (knopf) knopf.title = name ? 'Bestenliste (' + name + ')' : 'Bestenliste'; }
  function knopfBauen() {
    if (!cfg || cfg.knopf === 'aus') return;
    stileEinbauen();
    knopf = el('button', { class: 'bl-k ' + (cfg.knopf || 'ul'), type: 'button', 'aria-label': 'Bestenliste', onclick: oeffne }, '🏆');
    aktualisiereKnopf();
    document.body.append(knopf);
  }

  // ------------------------------------------------------------ Start
  async function uebernehmeHash() {
    const m = /[#&]lb=([a-f0-9]{32})/.exec(location.hash || '');
    if (!m) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (_) { /* egal */ }
    if (m[1] === token) return;
    const r = await post('/api/anmelden', { token: m[1] });
    if (r.status === 200) { token = r.token; name = r.name; ls.set(LS_TOKEN, token); ls.set(LS_NAME, name); ls.del(LS_SPAETER); aktualisiereKnopf(); }
  }
  async function start(opt) {
    cfg = opt;
    // Olympia-Raeume (Ticket im Link): keine Namensabfrage und kein Knopf mitten im Wettkampf
    if (OLYMPIA) { cfg.frage = false; cfg.knopf = 'aus'; }
    const bereit = () => {
      knopfBauen();
      hol('/healthz');   // Dienst aufwecken (Render Free schlaeft nach 15 Minuten)
      uebernehmeHash().then(() => {
        const spaeter = +ls.get(LS_SPAETER) || 0;
        if (!token && (!spaeter || Date.now() - spaeter > 7 * 86400_000) && cfg.frage !== false) {
          // Die Namensabfrage kommt nur, wenn gerade nichts gespielt wird (cfg.ruhig, z. B. Menue sichtbar)
          const frage = () => { if (token || ui) return; if (!cfg.ruhig || cfg.ruhig()) nameFenster(); else setTimeout(frage, 3000); };
          setTimeout(frage, cfg.frageNach || 1500);
        }
        else flush('start');
      });
      setInterval(() => flush('takt'), FLUSH_MS);
    };
    if (document.body) bereit(); else addEventListener('DOMContentLoaded', bereit);
  }
  function melde(teil) {
    if (!cfg) return;
    if (teil && teil.skill) Object.assign(wartend.skill, teil.skill);
    if (teil && teil.fort) wartend.fort = teil.fort;
    if (token) setTimeout(() => flush('melde'), 300);
  }

  window.Bestenliste = { start, melde, oeffne, daten: () => nutzlast(), flush: () => flush('manuell'), get name() { return name; }, get token() { return token; } };
})();
