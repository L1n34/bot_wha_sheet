'use strict';
// Logica del bot: legge una lista di righe (numeri, link di gruppo, link a Google Sheet),
// scrive su WhatsApp Web, e per le righe "foglio" legge anche le celle del Google Sheet indicato.
// Si collega a un browser Chromium già aperto (porta di debug).

const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  cdpUrl: 'http://localhost:9222',
  delayMinSec: 15,
  delayMaxSec: 35,
  extraPauseChance: 0.06,
  extraPauseMinSec: 15,
  extraPauseMaxSec: 40,
  longBreakEveryMin: 25,
  longBreakEveryMax: 40,
  longBreakMinMin: 1,
  longBreakMaxMin: 2,
  scrittura: 'umano', // 'umano' = carattere per carattere, 'incolla' = tutto insieme
  typeMinMs: 18,
  typeMaxMs: 50,
  modalitaGruppi: 'scrivi', // 'scrivi' = manda il messaggio al gruppo, 'estrai' = legge i partecipanti e li scrive su un foglio
  sheetEstrazione: '', // url del Google Sheet dove scrivere i partecipanti estratti, se modalitaGruppi è 'estrai'
  contattiSalvati: 'manda', // 'manda' = invia anche a chi è già un contatto salvato (colorato ocra), 'salta' = non gli invia nulla
};

// Su Mac le scorciatoie usano Cmd (Meta), su Windows Ctrl.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

const rnd = (a, b) => a + Math.random() * (b - a);
const rawSleep = (ms) => new Promise((r) => setTimeout(r, ms));

class StopSignal extends Error {
  constructor() { super('Fermato dall\'utente'); this.name = 'StopSignal'; }
}

// ---------- utilità celle / colori ----------
const colToNum = (s) => [...s].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0);
function numToCol(n) {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function parseRange(text) {
  const t = String(text || '').trim().toUpperCase().replace(/^.*!/, '').replace(/\$/g, '');
  const m = t.match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/);
  if (!m) return null;
  const c1 = colToNum(m[1]), r1 = +m[2];
  const c2 = m[3] ? colToNum(m[3]) : c1, r2 = m[4] ? +m[4] : r1;
  return { c1: Math.min(c1, c2), c2: Math.max(c1, c2), r1: Math.min(r1, r2), r2: Math.max(r1, r2) };
}

function toRGB(color) {
  if (!color) return null;
  const c = color.trim().toLowerCase();
  let m = c.match(/^#([0-9a-f]{6})$/);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = c.match(/^#([0-9a-f]{3})$/);
  if (m) return [0, 1, 2].map((i) => parseInt(m[1][i] + m[1][i], 16));
  m = c.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (m) return [+m[1], +m[2], +m[3]];
  return null;
}
// "verde" = il canale verde prevale nettamente su rosso e blu
function isGreenColor(color) {
  const rgb = toRGB(color);
  if (!rgb) return false;
  const [r, g, b] = rgb;
  return g > r + 15 && g > b + 15;
}
// "giallo ocra" = rosso e verde alti e vicini fra loro, blu nettamente piu' basso
function isOcraColor(color) {
  const rgb = toRGB(color);
  if (!rgb) return false;
  const [r, g, b] = rgb;
  return r > b + 40 && g > b + 40 && Math.abs(r - g) < 60 && r > 120;
}
const COLORE_VERDE_DEFAULT = [182, 215, 168];
const COLORE_OCRA_DEFAULT = [191, 144, 0]; // vicino al "giallo scuro 2" della tavolozza di Sheets

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

// Tabella HTML copiata da Google Sheets -> matrice di { text, bg }
function parseHtmlTable(html) {
  const rows = [];
  const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = trRe.exec(html))) {
    const cells = [];
    const tdRe = /<td([^>]*)>([\s\S]*?)<\/td>/gi;
    let c;
    while ((c = tdRe.exec(m[1]))) {
      const sm = c[1].match(/style=(?:"([^"]*)"|'([^']*)')/i);
      const style = decodeEntities(sm ? sm[1] || sm[2] || '' : '');
      const bgm = style.match(/background(?:-color)?\s*:\s*([^;]+)/i);
      const text = decodeEntities(c[2].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).trim();
      cells.push({ text, bg: bgm ? bgm[1].trim() : '' });
    }
    rows.push(cells);
  }
  return rows;
}

const NAME_BOX = 'input.waffle-name-box, #t-name-box input';
const COMPOSER = 'footer [contenteditable="true"]';

// ---------- riconoscimento del tipo di riga ----------
const RE_SHEET = /^https:\/\/docs\.google\.com\/spreadsheets\/[^\s]+/i;
const RE_GROUP = /^https:\/\/chat\.whatsapp\.com\/[^\s]+/i;

// Il numero deve avere il prefisso internazionale: +39... oppure 0039...
// Senza prefisso non si invia: nessun prefisso viene aggiunto da solo.
function normalizeNumber(raw) {
  const s = String(raw || '').replace(/[^\d+]/g, '');
  if (s.startsWith('+')) return s.slice(1).replace(/\D/g, '');
  if (s.startsWith('00')) return s.slice(2).replace(/\D/g, '');
  return '';
}

// Spiega perche' un numero non va bene, per scriverlo nel registro.
function motivoNumero(raw) {
  const t = String(raw || '').trim();
  if (!t.replace(/\D/g, '')) return "non e' un numero";
  const s = t.replace(/[^\d+]/g, '');
  if (!s.startsWith('+') && !s.startsWith('00')) return 'manca il prefisso internazionale (scrivi +39 ... oppure 0039 ...)';
  return 'numero troppo corto';
}

// Classifica una riga della lista: 'sheet' | 'gruppo' | 'numero' | 'invalido' | 'vuoto'.
function classificaRiga(raw) {
  const t = String(raw || '').trim();
  if (!t) return { tipo: 'vuoto' };
  if (RE_SHEET.test(t)) return { tipo: 'sheet', url: t.match(RE_SHEET)[0] };
  if (RE_GROUP.test(t)) return { tipo: 'gruppo', url: t.match(RE_GROUP)[0] };
  const numero = normalizeNumber(t);
  if (numero && numero.length >= 8) return { tipo: 'numero', numero };
  return { tipo: 'invalido', motivo: motivoNumero(t) };
}

class Bot {
  constructor(opts = {}) {
    this.dataDir = opts.dataDir || process.cwd();
    this.cfg = { ...DEFAULTS, ...(opts.config || {}) };
    this.onLog = opts.onLog || (() => {});
    this.onStats = opts.onStats || (() => {});
    this.onState = opts.onState || (() => {});
    this.onWaitSheet = opts.onWaitSheet || (() => {}); // chiamato quando serve "Continua" per un foglio
    this.state = 'idle';
    this.stats = this._emptyStats();
    this.paused = false;
    this.stopped = false;
    this.browser = null;
    this.context = null;
    this.wa = null;
    this.nextLongBreakAt = 0;
    this.sendTimes = [];
    this.greenSourceRef = null;
    this.greenSourceColor = null;
    this.ocraSourceRef = null;
    this.ocraSourceColor = null;
    this.sheetContinue = null; // resolver della Promise che sblocca una riga "foglio" in attesa
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  _emptyStats() {
    return {
      total: 0, sent: 0, errors: 0,
      skippedGreen: 0, skippedDone: 0, skippedEmpty: 0, skippedInvalid: 0,
      current: '', currentRef: '', messageIdx: 0, messageCount: 0, nextAt: 0, rangeText: '',
      estTotalMs: 0, endAt: 0,
    };
  }

  log(level, text) { this.onLog({ t: Date.now(), level, text }); }
  setState(s) { this.state = s; this.onState(s); }
  setStats(patch) { Object.assign(this.stats, patch); this.onStats({ ...this.stats }); }

  // ----- ritmo di invio -----
  // Lo slider manda la pausa media voluta in secondi: da li' ricavo tutte le attese.
  setPausa(mediaSec) {
    const m = Math.max(3, Number(mediaSec) || 25);
    this.cfg.delayMinSec = Math.max(2, Math.round(m * 0.6));
    this.cfg.delayMaxSec = Math.round(m * 1.4);
    this.cfg.extraPauseMinSec = Math.max(2, Math.round(m * 0.6));
    this.cfg.extraPauseMaxSec = Math.round(m * 1.6);
    this.cfg.longBreakMinMin = Math.max(0.3, +(m / 25).toFixed(2));
    this.cfg.longBreakMaxMin = Math.max(0.6, +(m / 12.5).toFixed(2));
  }

  // ----- stima dei tempi -----
  avgSendMs() {
    if (!this.sendTimes.length) return this.cfg.scrittura === 'incolla' ? 8000 : 14000;
    return this.sendTimes.reduce((a, b) => a + b, 0) / this.sendTimes.length;
  }
  avgPauseMs() {
    const c = this.cfg;
    const base = (c.delayMinSec + c.delayMaxSec) / 2;
    const extra = c.extraPauseChance * ((c.extraPauseMinSec + c.extraPauseMaxSec) / 2);
    const ogni = (c.longBreakEveryMin + c.longBreakEveryMax) / 2;
    const lunga = ogni > 0 ? (((c.longBreakMinMin + c.longBreakMaxMin) / 2) * 60) / ogni : 0;
    return (base + extra + lunga) * 1000;
  }
  estRemainingMs(n) {
    if (n <= 0) return 0;
    return n * this.avgSendMs() + (n - 1) * this.avgPauseMs();
  }

  // ----- controllo -----
  pause() { if (this.state === 'running') { this.paused = true; this.setState('paused'); this.log('info', 'Pausa richiesta: si ferma dopo il messaggio in corso.'); } }
  resume() { if (this.paused) { this.paused = false; this.setState('running'); this.log('info', 'Ripreso.'); } }
  stop() {
    this.stopped = true; this.paused = false;
    if (this.sheetContinue) { this.sheetContinue(); this.sheetContinue = null; }
  }
  clearStop() { this.stopped = false; this.paused = false; }

  // chiamata dalla UI quando l'utente ha selezionato il range nel foglio e preme "Continua"
  confermaSelezioneFoglio() {
    if (this.sheetContinue) { this.sheetContinue(); this.sheetContinue = null; }
  }

  async sleep(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (this.stopped) throw new StopSignal();
      await rawSleep(Math.min(200, end - Date.now()));
    }
    if (this.stopped) throw new StopSignal();
  }

  async idle(ms) {
    let end = Date.now() + ms;
    this.setStats({ nextAt: end });
    while (Date.now() < end) {
      if (this.stopped) throw new StopSignal();
      if (this.paused) {
        const t0 = Date.now();
        while (this.paused && !this.stopped) await rawSleep(200);
        end += Date.now() - t0;
        this.setStats({ nextAt: end });
        continue;
      }
      await rawSleep(Math.min(200, end - Date.now()));
    }
    this.setStats({ nextAt: 0 });
  }

  async gate() {
    if (this.stopped) throw new StopSignal();
    if (this.paused) {
      while (this.paused && !this.stopped) await rawSleep(200);
      if (this.stopped) throw new StopSignal();
    }
  }

  // aspetta che l'utente prema "Continua" dopo aver selezionato il range nel foglio
  async aspettaContinua(ref) {
    this.onWaitSheet({ waiting: true, ref });
    await new Promise((resolve) => { this.sheetContinue = resolve; });
    this.onWaitSheet({ waiting: false, ref });
    if (this.stopped) throw new StopSignal();
  }

  // ----- collegamento al browser -----
  async connect(timeout = 2000) {
    if (this.browser && this.browser.isConnected()) return true;
    try {
      this.browser = await chromium.connectOverCDP(this.cfg.cdpUrl, { timeout });
    } catch {
      this.browser = null;
      return false;
    }
    this.browser.on('disconnected', () => {
      this.browser = null; this.context = null; this.wa = null;
    });
    this.context = this.browser.contexts()[0];
    await this.context
      .grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://docs.google.com' })
      .catch(() => {});
    return true;
  }

  async status() {
    const s = { browser: false, wa: false };
    if (!this.browser || !this.browser.isConnected()) return s;
    s.browser = true;
    try {
      const pages = this.context.pages();
      this.wa = pages.find((p) => p.url().includes('web.whatsapp.com')) || null;
      if (this.wa) s.wa = (await this.wa.locator('#pane-side, [data-icon="new-chat-outline"]').count()) > 0;
    } catch { /* pagina in caricamento */ }
    return s;
  }

  async disconnect() {
    try { if (this.browser) await this.browser.close(); } catch { /* già chiuso */ }
    this.browser = null; this.context = null; this.wa = null;
  }

  // ----- Google Sheets (per le righe di tipo "sheet") -----

  // trova una tab già aperta su quell'url, altrimenti ne apre una nuova
  async apriOTrovaFoglio(url) {
    const pages = this.context.pages();
    let p = pages.find((pg) => pg.url().startsWith(url.split('/edit')[0]));
    if (!p) {
      p = await this.context.newPage();
      await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    }
    await p.bringToFront();
    return p;
  }

  async gotoCell(sheet, ref) {
    await sheet.bringToFront();
    const nameBox = sheet.locator(NAME_BOX).first();
    for (let tentativo = 0; tentativo < 2; tentativo++) {
      await nameBox.click({ timeout: 10000 });
      await this.sleep(150);
      await sheet.keyboard.press(`${MOD}+a`);
      await sheet.keyboard.type(ref);
      await sheet.keyboard.press('Enter');
      await this.sleep(500);
      const ora = (await nameBox.inputValue({ timeout: 4000 }).catch(() => null));
      if (ora === null) return;
      const v = ora.toUpperCase().replace(/\$/g, '');
      if (v === ref.toUpperCase() || v.startsWith(ref.toUpperCase().split(':')[0])) return;
    }
    throw new Error(`non riesco a spostarmi sulla cella ${ref} nel foglio`);
  }

  async readCellText(sheet, ref) {
    await this.gotoCell(sheet, ref);
    const bar = sheet.locator('#t-formula-bar-input .cell-input, #t-formula-bar-input').first();
    return ((await bar.innerText({ timeout: 5000 })) || '').trim();
  }

  async copySelectionAsMatrix(sheet) {
    try {
      await sheet.bringToFront();
      await sheet.keyboard.press(`${MOD}+c`);
      await this.sleep(700);
      const html = await sheet.evaluate(async () => {
        const items = await navigator.clipboard.read();
        for (const it of items) {
          if (it.types.includes('text/html')) return await (await it.getType('text/html')).text();
        }
        return '';
      });
      const matrix = parseHtmlTable(html || '');
      return matrix.length ? matrix : null;
    } catch (e) {
      if (e instanceof StopSignal) throw e;
      return null;
    }
  }

  async selectionRange(sheet) {
    await sheet.bringToFront();
    const nameBox = sheet.locator(NAME_BOX).first();
    return parseRange(await nameBox.inputValue({ timeout: 10000 }));
  }

  // ----- colorazione della cella -----
  async findFillButton(sheet) {
    return await sheet
      .evaluate(() => {
        const re = /riempimento|fill ?color|relleno|remplissage|llfarbe|preenchimento|achtergrondkleur/i;
        const candidati = [];
        for (const e of document.querySelectorAll('[role="button"],button,[aria-label],[data-tooltip],[id]')) {
          const id = e.id || '';
          const txt = id + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('data-tooltip') || '');
          if (!re.test(txt) && !/fillcolor/i.test(id)) continue;
          const r = e.getBoundingClientRect();
          if (r.width < 8 || r.height < 8) continue;
          if (r.bottom <= 0 || r.top >= window.innerHeight) continue;
          const cx = Math.round(r.left + r.width / 2);
          const cy = Math.round(r.top + r.height / 2);
          let cliccabile = false;
          try {
            const top = document.elementFromPoint(cx, cy);
            cliccabile = !!top && (top === e || e.contains(top) || top.contains(e));
          } catch (_) {}
          candidati.push({ x: cx, y: cy, cliccabile, top: r.top });
        }
        if (!candidati.length) return null;
        candidati.sort((a, b) => (b.cliccabile - a.cliccabile) || (b.top - a.top));
        return { x: candidati[0].x, y: candidati[0].y };
      })
      .catch(() => null);
  }

  async openOverflow(sheet) {
    const p = await sheet
      .evaluate(() => {
        const re = /^(altro|more|m.s|plus|mehr)$|altre opzioni|more items|altri elementi|overflow/i;
        const yMax = Math.max(320, window.innerHeight * 0.5);
        for (const e of document.querySelectorAll('[role="button"],button')) {
          const txt = (e.id || '') + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('data-tooltip') || '');
          if (!re.test(txt.trim())) continue;
          const r = e.getBoundingClientRect();
          if (r.width < 8 || r.top < 0 || r.top > yMax) continue;
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        }
        return null;
      })
      .catch(() => null);
    if (!p) return false;
    await sheet.mouse.click(p.x, p.y);
    await this.sleep(600);
    return true;
  }

  // Nella tavolozza aperta sotto il secchiello cerca la pastiglia del colore voluto.
  // Cerca per colore, non per nome, e resta vicino al pulsante per non pescare altri colori della pagina.
  async findSwatch(sheet, btn, target) {
    return await sheet
      .evaluate(
        ({ b, t }) => {
          let best = null;
          let bestD = 1e9;
          let colorate = 0;
          const distMaxY = Math.max(640, window.innerHeight * 0.85);
          const distMaxX = Math.max(560, window.innerWidth * 0.6);
          for (const e of document.querySelectorAll('div,span,td,li,button')) {
            const r = e.getBoundingClientRect();
            if (r.width < 8 || r.width > 56 || r.height < 8 || r.height > 56) continue;
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            if (cy <= b.y || cy - b.y > distMaxY || Math.abs(cx - b.x) > distMaxX) continue;
            const cs = getComputedStyle(e);
            if (cs.visibility === 'hidden' || cs.display === 'none') continue;
            const m = cs.backgroundColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
            if (!m) continue;
            if (m[4] !== undefined && +m[4] < 0.5) continue;
            const c = [+m[1], +m[2], +m[3]];
            if (c[0] === 255 && c[1] === 255 && c[2] === 255) continue;
            colorate++;
            // scarta bianco e grigio chiaro (icone, sfondi), qualunque tonalita' colorata passa:
            // cosi' il riconoscimento funziona per il verde come per l'ocra o altri colori.
            const max = Math.max(c[0], c[1], c[2]), min = Math.min(c[0], c[1], c[2]);
            if (max - min < 20 && max > 190) continue;
            const d = Math.abs(c[0] - t[0]) + Math.abs(c[1] - t[1]) + Math.abs(c[2] - t[2]);
            if (d < bestD) { bestD = d; best = { x: Math.round(cx), y: Math.round(cy) }; }
          }
          return colorate >= 15 && best ? best : null;
        },
        { b: btn, t: target }
      )
      .catch(() => null);
  }

  async dumpToolbar(sheet) {
    return await sheet
      .evaluate(() => {
        const out = [];
        const yMax = Math.max(320, window.innerHeight * 0.5);
        for (const e of document.querySelectorAll('[role="button"],button,[role="menuitem"]')) {
          const r = e.getBoundingClientRect();
          if (r.width < 8 || r.height < 8 || r.top > yMax) continue;
          const v = [e.id || '', e.getAttribute('aria-label') || '', e.getAttribute('data-tooltip') || '']
            .filter(Boolean).join(' | ');
          if (v && !out.includes(v)) out.push(v);
        }
        return out.slice(0, 50);
      })
      .catch(() => []);
  }

  // Riserva: copia il formato da una cella gia' dello stesso colore (Ctrl+C, poi Ctrl+Alt+V = incolla solo formato).
  async paintColoreByFormat(sheet, ref, sourceRef) {
    if (!sourceRef || sourceRef === ref) return false;
    await this.gotoCell(sheet, sourceRef);
    await sheet.keyboard.press(`${MOD}+c`);
    await this.sleep(500);
    await this.gotoCell(sheet, ref);
    await sheet.keyboard.press(`${MOD}+Alt+v`);
    await this.sleep(800);
    await sheet.keyboard.press('Escape').catch(() => {});
    return true;
  }
  // compatibilita'
  async paintGreenByFormat(sheet, ref) { return this.paintColoreByFormat(sheet, ref, this.greenSourceRef); }

  // colore: 'verde' (invio normale) oppure 'ocra' (il numero e' un contatto salvato su WhatsApp).
  async paintColore(sheet, ref, colore) {
    await this.gotoCell(sheet, ref);
    const target = colore === 'ocra'
      ? (this.ocraSourceColor || COLORE_OCRA_DEFAULT)
      : (this.greenSourceColor || COLORE_VERDE_DEFAULT);
    const sourceRef = colore === 'ocra' ? this.ocraSourceRef : this.greenSourceRef;

    let btn = await this.findFillButton(sheet);
    if (!btn && (await this.openOverflow(sheet))) btn = await this.findFillButton(sheet);
    if (btn) {
      await sheet.mouse.click(btn.x, btn.y);
      await this.sleep(700);
      const sw = await this.findSwatch(sheet, btn, target);
      if (sw) {
        await sheet.mouse.click(sw.x, sw.y);
        await this.sleep(700);
        return;
      }
      await sheet.keyboard.press('Escape').catch(() => {});
      this.log('warn', 'secchiello trovato ma tavolozza non riconosciuta, provo col copia-formato');
    }

    if (await this.paintColoreByFormat(sheet, ref, sourceRef)) {
      if ((await this.cellIsColore(sheet, ref, colore)) === true) return;
    }

    const barra = (await this.dumpToolbar(sheet)) || [];
    try {
      fs.writeFileSync(
        path.join(this.dataDir, 'diagnostica.txt'),
        'PULSANTI DELLA BARRA DI GOOGLE SHEETS\r\n' + new Date().toISOString() + '\r\n\r\n' +
          (barra.length ? barra.join('\r\n') : 'nessun pulsante trovato') + '\r\n'
      );
    } catch (_) {}
    this.log('warn', 'Diagnostica salvata in diagnostica.txt (pulsante «Cartella dati»). Pulsanti visti: ' + barra.length);
    throw new Error('non trovo il secchiello del colore (il foglio e\' in sola lettura?)');
  }
  // compatibilita'
  async paintGreen(sheet, ref) { return this.paintColore(sheet, ref, 'verde'); }

  async cellIsColore(sheet, ref, colore) {
    await this.gotoCell(sheet, ref);
    const m = await this.copySelectionAsMatrix(sheet);
    if (!m || !m[0] || !m[0][0]) return null;
    return colore === 'ocra' ? isOcraColor(m[0][0].bg) : isGreenColor(m[0][0].bg);
  }
  // compatibilita'
  async cellIsGreen(sheet, ref) { return this.cellIsColore(sheet, ref, 'verde'); }

  loadDone() {
    try { return new Set(JSON.parse(fs.readFileSync(path.join(this.dataDir, 'fatti.json'), 'utf8'))); }
    catch { return new Set(); }
  }
  saveDone(set) { fs.writeFileSync(path.join(this.dataDir, 'fatti.json'), JSON.stringify([...set], null, 2)); }

  // Legge le celle selezionate in un foglio gia' aperto e prepara le entry da lavorare.
  // Ogni voce ottenuta ha { tipo:'numero', numero, ref, key, sheet, sheetRef } cosi' puo' essere
  // processata da run() come le altre righe della lista, con colorazione al termine.
  // Verde = messaggio gia' partito: si salta. L'ocra invece significa solo "e' un contatto
  // gia' individuato" (puo' arrivare anche da «Controlla risposte» senza aver scritto nulla):
  // non va saltato qui, altrimenti un invio vero non partirebbe mai per chi e' gia' stato
  // marcato come contatto. Se il messaggio era gia' stato inviato davvero, a saltarlo ci
  // pensa comunque il registro «done» qui sotto.
  async leggiSelezioneFoglio(sheet, sheetUrl, soloDaFare = true) {
    let range = await this.selectionRange(sheet);
    if (!range) throw new Error('Selezione non riconosciuta: nel foglio seleziona un\'area di celle (es. A2:A20).');
    if (range.r2 - range.r1 > 5000 || range.c2 - range.c1 > 50) throw new Error('Selezione troppo grande.');

    const gid = (sheet.url().match(/gid=(\d+)/) || [])[1] || '0';
    const matrix = await this.copySelectionAsMatrix(sheet);
    if (!matrix) this.log('warn', 'Lettura colori non disponibile in questo browser: evito i doppioni solo con il registro interno.');

    const done = this.loadDone();
    const todo = [];
    const c = { skippedGreen: 0, skippedDone: 0, skippedEmpty: 0, skippedInvalid: 0 };

    for (let r = range.r1; r <= range.r2; r++) {
      for (let col = range.c1; col <= range.c2; col++) {
        const ref = numToCol(col) + r;
        let text, bg = '';
        if (matrix) {
          const cell = matrix[r - range.r1] && matrix[r - range.r1][col - range.c1];
          text = cell ? cell.text : '';
          bg = cell ? cell.bg : '';
        } else {
          text = await this.readCellText(sheet, ref);
        }
        if (!text) { c.skippedEmpty++; continue; }
        if (soloDaFare && matrix && isGreenColor(bg)) {
          c.skippedGreen++;
          if (!this.greenSourceRef) { this.greenSourceRef = ref; this.greenSourceColor = toRGB(bg); }
          continue;
        }
        if (matrix && isOcraColor(bg) && !this.ocraSourceRef) {
          this.ocraSourceRef = ref;
          this.ocraSourceColor = toRGB(bg);
        }
        const number = normalizeNumber(text);
        if (!number || number.length < 8) {
          c.skippedInvalid++;
          const perche = motivoNumero(text);
          this.log('error', `${ref}: ${perche} -> ${text}`);
          try { fs.appendFileSync(path.join(this.dataDir, 'errori.log'), `${new Date().toISOString()} ${ref} ${text} ${perche}\n`); } catch (_) {}
          continue;
        }
        const key = `sheet:${gid}:${ref}:${number}`;
        if (soloDaFare && done.has(key)) { c.skippedDone++; continue; }
        todo.push({ tipo: 'numero', numero: number, ref, key, sheet, sheetRef: ref });
      }
    }

    const rangeText = `${numToCol(range.c1)}${range.r1}:${numToCol(range.c2)}${range.r2}`;
    this.log('info', `Foglio ${rangeText}: da inviare ${todo.length}, già verdi ${c.skippedGreen}, già fatti ${c.skippedDone}, vuote ${c.skippedEmpty}, non valide ${c.skippedInvalid}`);
    Object.assign(this._ultimoConteggio || (this._ultimoConteggio = {}), c);
    return todo;
  }

  // ----- lettura della lista mista (textarea) -----
  // Prepara l'elenco delle "entry" da lavorare a partire dal testo incollato: una riga
  // puo' essere un numero, un link di gruppo, oppure un link a un Google Sheet (in quel
  // caso la entry resta "in sospeso": verra' espansa durante run() quando si apre il
  // foglio e si aspetta la selezione dell'utente).
  readList(testo) {
    this.setState('reading');
    const righe = String(testo || '').split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
    const done = this.loadDone();
    const todo = [];
    const visti = new Set();
    const c = { skippedGreen: 0, skippedDone: 0, skippedEmpty: 0, skippedInvalid: 0 };

    righe.forEach((riga, i) => {
      const cls = classificaRiga(riga);
      const n = i + 1;

      if (cls.tipo === 'vuoto') { c.skippedEmpty++; return; }

      if (cls.tipo === 'invalido') {
        c.skippedInvalid++;
        this.log('error', `riga ${n}: ${cls.motivo} -> ${riga}`);
        try { fs.appendFileSync(path.join(this.dataDir, 'errori.log'), `${new Date().toISOString()} riga ${n} ${riga} ${cls.motivo}\n`); } catch (_) {}
        return;
      }

      if (cls.tipo === 'sheet') {
        // placeholder: espansa in run() quando arriva il turno di questa riga
        todo.push({ tipo: 'sheet', url: cls.url, ref: 'riga ' + n });
        return;
      }

      if (cls.tipo === 'gruppo') {
        if (visti.has('g:' + cls.url)) { c.skippedGreen++; return; }
        visti.add('g:' + cls.url);
        const key = 'gruppo:' + cls.url;
        if (done.has(key)) { c.skippedDone++; return; }
        todo.push({ tipo: 'gruppo', url: cls.url, ref: 'riga ' + n, key });
        return;
      }

      // numero
      if (visti.has('n:' + cls.numero)) { c.skippedGreen++; return; }
      visti.add('n:' + cls.numero);
      const key = 'lista:' + cls.numero;
      if (done.has(key)) { c.skippedDone++; return; }
      todo.push({ tipo: 'numero', numero: cls.numero, ref: 'riga ' + n, key });
    });

    const nSheet = todo.filter((t) => t.tipo === 'sheet').length;
    const nGruppo = todo.filter((t) => t.tipo === 'gruppo').length;
    const nNumero = todo.filter((t) => t.tipo === 'numero').length;
    this.log(
      'info',
      `Lista di ${righe.length} righe: ${nNumero} numeri, ${nGruppo} gruppi, ${nSheet} fogli da leggere` +
        ` — gia' fatti ${c.skippedDone}, doppioni ${c.skippedGreen}, non validi ${c.skippedInvalid}`
    );
    this.setStats({
      ...this._emptyStats(), ...c, total: todo.length,
      rangeText: righe.length + ' righe', estTotalMs: this.estRemainingMs(todo.length),
    });
    this.setState('ready');
    return todo;
  }

  // ----- WhatsApp Web -----
  async composerVisible(ms) {
    try { await this.wa.locator(COMPOSER).first().waitFor({ state: 'visible', timeout: ms }); return true; }
    catch { return false; }
  }

  setScrittura(v) { this.cfg.scrittura = v === 'incolla' ? 'incolla' : 'umano'; }

  // 'scrivi' = manda il messaggio al gruppo (comportamento di sempre), 'estrai' = per
  // ogni riga-gruppo legge i partecipanti e li scrive su un Google Sheet invece di
  // scrivere nulla nella chat. sheetUrl e' obbligatorio solo per 'estrai'.
  setModalitaGruppi(v, sheetUrl) {
    this.cfg.modalitaGruppi = v === 'estrai' ? 'estrai' : 'scrivi';
    this.cfg.sheetEstrazione = this.cfg.modalitaGruppi === 'estrai' ? String(sheetUrl || '').trim() : '';
  }

  // 'manda' = invia anche a chi e' gia' un contatto salvato (comportamento di sempre,
  // colorato ocra sul foglio), 'salta' = a chi e' gia' un contatto non invia nulla.
  setContattiSalvati(v) { this.cfg.contattiSalvati = v === 'salta' ? 'salta' : 'manda'; }

  async typeLines(lines) {
    const wa = this.wa;
    await this.sleep(rnd(250, 700));

    if (this.cfg.scrittura === 'incolla') {
      for (let i = 0; i < lines.length; i++) {
        if (i > 0) {
          await wa.keyboard.press('Shift+Enter');
          await this.sleep(rnd(120, 300));
        }
        await wa.keyboard.insertText(lines[i]);
        await this.sleep(rnd(80, 200));
      }
      await this.sleep(rnd(250, 600));
      return;
    }

    for (let i = 0; i < lines.length; i++) {
      if (i > 0) {
        await wa.keyboard.press('Shift+Enter');
        await this.sleep(rnd(300, 900));
      }
      let n = 0;
      for (const ch of Array.from(lines[i])) {
        if (/^[\x20-\x7e]$/.test(ch)) await wa.keyboard.type(ch);
        else await wa.keyboard.insertText(ch);
        await this.sleep(rnd(this.cfg.typeMinMs, this.cfg.typeMaxMs));
        n++;
        if (n % Math.floor(rnd(10, 24)) === 0) await this.sleep(rnd(120, 350));
        else if (ch === ' ' && Math.random() < 0.06) await this.sleep(rnd(150, 350));
      }
    }
    await this.sleep(rnd(250, 600));
  }

  // Apre la chat di un numero tramite "Nuova chat" + ricerca. Riusato sia per
  // inviare sia per controllare le risposte, senza scrivere nulla.
  async openChat(number) {
    const wa = this.wa;
    await wa.bringToFront();
    await wa.keyboard.press('Escape');
    await this.sleep(300);
    await wa.keyboard.press('Escape');
    await this.sleep(300);

    const newChat = wa
      .locator('[aria-label="Nuova chat"], [aria-label="New chat"], [data-icon="new-chat-outline"], [data-icon="chat"]')
      .first();
    await this.sleep(rnd(200, 500));
    await newChat.click({ timeout: 10000 });
    await this.sleep(rnd(350, 800));

    for (const ch of '+' + number) {
      await wa.keyboard.type(ch);
      await this.sleep(rnd(25, 70));
    }
    await this.sleep(rnd(900, 1500));

    await wa.keyboard.press('Enter');
    let opened = await this.composerVisible(4000);
    if (!opened) {
      await wa.keyboard.press('ArrowDown');
      await this.sleep(300);
      await wa.keyboard.press('Enter');
      opened = await this.composerVisible(4000);
    }
    if (!opened) {
      await wa.locator('[role="listitem"], [role="option"]').first().click({ timeout: 3000 }).catch(() => {});
      opened = await this.composerVisible(4000);
    }
    return opened;
  }

  // Apre la chat di un gruppo navigando direttamente al link d'invito. WhatsApp Web
  // porta dritto alla chat se si e' gia' membri del gruppo; se non lo si e', mostra
  // l'anteprima con un tasto per entrare, che qui non viene premuto automaticamente
  // (unirsi a un gruppo non chiesto non e' un'azione da fare senza controllo umano).
  async openGroup(url) {
    const wa = this.wa;
    await wa.bringToFront();
    await wa.keyboard.press('Escape').catch(() => {});
    await this.sleep(300);

    await wa.evaluate((u) => { window.location.href = u; }, url).catch(() => {});
    await this.sleep(rnd(1200, 2000));

    const opened = await this.composerVisible(8000);
    if (!opened) {
      // puo' essere la pagina di anteprima "Accedi a WhatsApp per vedere i messaggi"
      // oppure un tasto "Apri chat" da premere una volta soli.
      const apriChat = wa.locator('text=/apri chat|open chat/i').first();
      if ((await apriChat.count().catch(() => 0)) > 0) {
        await apriChat.click({ timeout: 3000 }).catch(() => {});
        await this.sleep(1000);
      }
    }
    return await this.composerVisible(4000);
  }

  // Legge il nome mostrato in cima alla chat aperta (il titolo dell'intestazione).
  // Markup fragile (cambia tra versioni di WhatsApp Web): se non lo trova torna null.
  async leggiNomeChat() {
    return await this.wa
      .evaluate(() => {
        const header = document.querySelector('header');
        if (!header) return null;
        const span = header.querySelector('span[title]');
        const t = span ? (span.getAttribute('title') || span.textContent || '').trim() : '';
        return t || null;
      })
      .catch(() => null);
  }

  // true se il nome mostrato in cima alla chat e' un contatto salvato (un nome vero),
  // false se e' solo il numero stesso mostrato formattato, null se non determinabile.
  // Non si applica ai gruppi (il nome del gruppo non dice nulla sul contatto).
  eContatto(nome, numero) {
    if (!nome) return null;
    const soloCifre = nome.replace(/[^\d]/g, '');
    const cifreNumero = String(numero).replace(/[^\d]/g, '');
    if (soloCifre.length >= 6 && cifreNumero.slice(-soloCifre.length) === soloCifre) return false;
    return true;
  }

  // Apre il pannello "Info gruppo" della chat di gruppo gia' aperta, cliccando
  // sull'intestazione. Ritorna true se il pannello si apre.
  async apriInfoGruppo() {
    const wa = this.wa;
    const header = wa.locator('header').first();
    await header.click({ timeout: 5000 }).catch(() => {});
    await this.sleep(rnd(500, 900));
    const ok = await wa
      .locator('[data-testid="group-info-drawer"], section[data-testid="drawer-right"], div[role="dialog"]')
      .first()
      .waitFor({ state: 'visible', timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    return ok;
  }

  // Scorre la lista dei partecipanti nel pannello Info gruppo (gia' aperto) e per
  // ciascuno ritorna la riga del DOM da cliccare, il nome mostrato e, se gia' leggibile
  // senza aprire la scheda (partecipante non salvato: il numero stesso e' il titolo),
  // il numero. Il pannello va scrollato perche' la lista puo' essere lunga: scende
  // finche' il numero di righe trovate non si stabilizza.
  async elencoPartecipantiGrezzo() {
    const wa = this.wa;
    const container = wa
      .locator('[data-testid="group-info-drawer"] [data-testid="chatlist-panel-body"], [data-testid="group-info-drawer"] div[style*="overflow"]')
      .first();
    let prev = -1;
    for (let giri = 0; giri < 40; giri++) {
      const n = await wa
        .evaluate(() => document.querySelectorAll('[data-testid="group-info-drawer"] [data-testid^="cell-frame-"], [data-testid="group-info-drawer"] [role="listitem"]').length)
        .catch(() => 0);
      if (n === prev) break;
      prev = n;
      await container.evaluate((el) => { el.scrollTop += 600; }).catch(() => {});
      await this.sleep(rnd(250, 450));
    }
    return await wa
      .evaluate(() => {
        const righe = document.querySelectorAll('[data-testid="group-info-drawer"] [data-testid^="cell-frame-"], [data-testid="group-info-drawer"] [role="listitem"]');
        const out = [];
        righe.forEach((r, i) => {
          const span = r.querySelector('span[title]');
          const titolo = span ? (span.getAttribute('title') || span.textContent || '').trim() : '';
          if (!titolo) return;
          out.push({ indice: i, titolo });
        });
        return out;
      })
      .catch(() => []);
  }

  // true se il titolo mostrato per un partecipante e' gia' un numero di telefono
  // formattato (participante non salvato in rubrica) invece di un nome.
  eNumeroFormattato(titolo) {
    const cifre = (titolo || '').replace(/[^\d]/g, '');
    return cifre.length >= 8;
  }

  // Apre la scheda del singolo partecipante (clic sulla sua riga nel pannello Info
  // gruppo, gia' scrollato fino a renderla visibile) e legge il numero vero mostrato
  // li', poi torna al pannello Info gruppo premendo Indietro.
  async leggiNumeroDaSchedaPartecipante(indice) {
    const wa = this.wa;
    const riga = wa
      .locator('[data-testid="group-info-drawer"] [data-testid^="cell-frame-"], [data-testid="group-info-drawer"] [role="listitem"]')
      .nth(indice);
    await riga.scrollIntoViewIfNeeded().catch(() => {});
    await riga.click({ timeout: 5000 }).catch(() => {});
    await this.sleep(rnd(500, 900));

    const numero = await wa
      .evaluate(() => {
        // il numero compare come testo isolato, con il formato internazionale (+ e cifre/spazi)
        const candidati = document.querySelectorAll('[data-testid="drawer-right"] span, [data-testid="contact-info-drawer"] span');
        for (const el of candidati) {
          const t = (el.textContent || '').trim();
          if (/^\+?[\d\s]{8,}$/.test(t) && t.replace(/\D/g, '').length >= 8) return t;
        }
        return null;
      })
      .catch(() => null);

    // torna al pannello Info gruppo
    await wa.keyboard.press('Escape').catch(() => {});
    await this.sleep(rnd(400, 700));
    return numero;
  }

  // Estrae numero e nome di ogni partecipante di un gruppo gia' aperto: apre il
  // pannello Info gruppo, scorre la lista, e per ogni partecipante che mostra gia'
  // il numero lo prende direttamente; per chi e' un contatto salvato (mostra un
  // nome) apre la sua scheda per leggere il numero vero. Ritorna una lista di
  // { numero, nome } (nome vuoto se il partecipante non e' un contatto salvato).
  // Non scrive e non invia nulla.
  async estraiPartecipantiGruppo(url) {
    this.log('info', `Apro il gruppo per leggere i partecipanti: ${url}`);
    const opened = await this.openGroup(url);
    if (!opened) throw new Error('chat di gruppo non aperta (link non valido, o non sei membro del gruppo?)');

    const infoOk = await this.apriInfoGruppo();
    if (!infoOk) throw new Error('non trovo il pannello "Info gruppo" (la pagina di WhatsApp Web potrebbe essere cambiata)');
    await this.sleep(rnd(500, 900));

    const grezzo = await this.elencoPartecipantiGrezzo();
    this.log('info', `Trovati ${grezzo.length} partecipanti, leggo i numeri...`);

    const risultato = [];
    for (let i = 0; i < grezzo.length; i++) {
      await this.gate();
      const { indice, titolo } = grezzo[i];
      if (this.eNumeroFormattato(titolo)) {
        risultato.push({ numero: normalizeNumber(titolo), nome: '' });
        continue;
      }
      try {
        const numero = await this.leggiNumeroDaSchedaPartecipante(indice);
        risultato.push({ numero: numero ? normalizeNumber(numero) : '', nome: titolo });
      } catch (e) {
        if (e instanceof StopSignal) throw e;
        this.log('warn', `partecipante "${titolo}": non riesco a leggere il numero - ${e.message}`);
        risultato.push({ numero: '', nome: titolo });
      }
      if (i % 5 === 0) this.setStats({ current: url, currentRef: `partecipanti ${i + 1}/${grezzo.length}` });
    }
    const senzaNumero = risultato.filter((r) => !r.numero).length;
    this.log('ok', `Estratti ${risultato.length} partecipanti (${senzaNumero} senza numero leggibile).`);
    await this.wa.keyboard.press('Escape').catch(() => {});
    return risultato;
  }

  // Scrive sul foglio, a partire dalla cella indicata e scendendo di riga in riga,
  // il numero nella prima colonna e il nome (se c'e') nella colonna accanto.
  async scriviPartecipantiSuFoglio(sheet, startRef, partecipanti) {
    const start = parseRange(startRef);
    if (!start) throw new Error(`cella di partenza non valida: ${startRef}`);
    const colNumero = start.c1;
    const colNome = start.c1 + 1;
    let riga = start.r1;
    for (const p of partecipanti) {
      const refNumero = numToCol(colNumero) + riga;
      await this.gotoCell(sheet, refNumero);
      await sheet.keyboard.type(p.numero ? '+' + p.numero : '(non letto)');
      if (p.nome) {
        const refNome = numToCol(colNome) + riga;
        await this.gotoCell(sheet, refNome);
        await sheet.keyboard.type(p.nome);
      }
      riga++;
    }
    this.log('ok', `Scritti ${partecipanti.length} partecipanti sul foglio a partire da ${startRef}.`);
  }

  // Apre ogni voce "numero" della lista solo per vedere se e' gia' un contatto
  // salvato su WhatsApp (nome vero in cima alla chat) o solo un numero senza nome,
  // senza scrivere ne' inviare nulla. Ritorna una Map key -> true/false/null.
  // Le voci "gruppo" e "sheet" non sono identificabili cosi': restano null e non
  // vengono spostate in cima.
  async identificaContatti(todo) {
    this.stopped = false;
    this.paused = false;
    this.setState('running');
    const numeri = todo.filter((t) => t.tipo === 'numero');
    this.log('info', `Controllo chi e' gia' un contatto salvato (${numeri.length} numeri)...`);

    const mappa = new Map();
    for (let i = 0; i < numeri.length; i++) {
      await this.gate();
      const { ref, numero, key } = numeri[i];
      this.setStats({ current: '+' + numero, currentRef: ref });
      try {
        const opened = await this.openChat(numero);
        if (!opened) { mappa.set(key, null); continue; }
        await this.sleep(rnd(250, 500));
        const nome = await this.leggiNomeChat();
        mappa.set(key, this.eContatto(nome, numero));
      } catch (e) {
        if (e instanceof StopSignal) throw e;
        mappa.set(key, null);
      }
    }
    const nContatti = [...mappa.values()].filter((v) => v === true).length;
    this.log('info', `Contatti gia' salvati: ${nContatti} su ${numeri.length}. Quelli vanno prima.`);
    return mappa;
  }

  // Ritorna { contatto, saltato } dove contatto e' true/false/null a seconda che il
  // destinatario risulti un contatto salvato (letto dal nome in cima alla chat appena
  // aperta), usato per scegliere il colore. Per i gruppi non e' applicabile: torna
  // sempre null. Se contatto e' true e l'opzione "contattiSalvati" e' 'salta', non
  // scrive e non invia nulla: chiude la chat e torna saltato=true.
  async sendWhatsApp(entry, lines) {
    const wa = this.wa;
    let opened;
    if (entry.tipo === 'gruppo') opened = await this.openGroup(entry.url);
    else opened = await this.openChat(entry.numero);

    if (!opened) {
      throw new Error(
        entry.tipo === 'gruppo'
          ? 'chat di gruppo non aperta (link non valido, o non sei membro del gruppo?)'
          : 'chat non aperta (numero non trovato su WhatsApp?)'
      );
    }
    const contatto = entry.tipo === 'gruppo' ? null : this.eContatto(await this.leggiNomeChat(), entry.numero);

    if (contatto === true && this.cfg.contattiSalvati === 'salta') {
      await wa.keyboard.press('Escape').catch(() => {});
      return { contatto, saltato: true };
    }

    await wa.locator(COMPOSER).first().click();
    await this.typeLines(lines);
    const before = await wa.locator('div.message-out').count();
    // controllo che il testo sia davvero nella casella prima di premere invio
    const pieno = await wa
      .evaluate(() => {
        const c = document.querySelector('footer [contenteditable="true"]');
        return !!c && c.innerText.replace(/[​\s]/g, '') !== '';
      })
      .catch(() => true);
    if (!pieno) throw new Error('il testo non e\' finito nella casella del messaggio');

    await wa.keyboard.press('Enter');

    // il messaggio e' partito se la casella si svuota, oppure se compare un nuovo messaggio in uscita
    const partito = await wa
      .waitForFunction(
        (n) => {
          const c = document.querySelector('footer [contenteditable="true"]');
          const vuota = !!c && c.innerText.replace(/[​\s]/g, '') === '';
          return vuota || document.querySelectorAll('div.message-out').length > n;
        },
        before,
        { timeout: 20000 }
      )
      .then(() => true)
      .catch(() => false);
    if (!partito) throw new Error('il messaggio non risulta inviato: la casella e\' ancora piena');

    // spunta di consegna: se non riesco a leggerla vado avanti lo stesso
    await wa
      .waitForFunction(
        () => {
          const all = document.querySelectorAll('div.message-out');
          if (!all.length) return true;
          return !all[all.length - 1].querySelector('[data-icon="msg-time"]');
        },
        null,
        { timeout: 15000 }
      )
      .catch(() => {});

    return { contatto, saltato: false };
  }

  // Guarda la chat gia' aperta e dice se contiene messaggi ricevuti (risposte)
  // e/o reazioni (emoji) su un messaggio nostro. Le reazioni sono una lettura
  // del DOM piu' fragile delle altre: se non riesce a leggerle in modo
  // affidabile, lo dice esplicitamente invece di affermare "nessuna reazione".
  async leggiStatoChat() {
    return await this.wa
      .evaluate(() => {
        const risposte = document.querySelectorAll('div.message-in').length;

        // le reazioni compaiono come un badge piccolo sovrapposto al messaggio;
        // il markup esatto cambia spesso tra versioni di WhatsApp Web, quindi
        // provo piu' selettori alternativi e se non trovo niente non concludo
        // "zero reazioni" con certezza.
        const badge = document.querySelectorAll(
          '[aria-label*="reaz" i], [aria-label*="reaction" i], ' +
          'span[data-emoji], .reaction-container, [data-icon*="reaction" i]'
        );
        let reazioni = 0;
        let letturaReazioniOk = true;
        try {
          for (const b of badge) {
            const r = b.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) reazioni++;
          }
        } catch (_) {
          letturaReazioniOk = false;
        }

        return { risposte, reazioni, letturaReazioniOk };
      })
      .catch(() => ({ risposte: 0, reazioni: 0, letturaReazioniOk: false }));
  }

  // Scorre la lista di voci (stessa forma di readList/leggiSelezioneFoglio) e dice per
  // ciascuna se ha risposto o reagito, senza scrivere o inviare nulla. Ne approfitta anche,
  // per le voci "numero", per vedere chi e' gia' un contatto salvato e colorare la cella
  // di ocra quando la voce viene da un foglio: solo il controllo e il colore, nessun
  // messaggio parte e nessuna cella viene segnata come "gia' inviata" nel registro.
  async checkReplies(todo) {
    this.stopped = false;
    this.paused = false;
    this.setState('running');
    this.setStats({ messageCount: 1, sent: 0, errors: 0 });

    const risultati = [];
    try {
      for (let i = 0; i < todo.length; i++) {
        await this.gate();
        const entry = todo[i];
        const etichetta = entry.tipo === 'gruppo' ? entry.url : '+' + entry.numero;
        this.setStats({ current: etichetta, currentRef: entry.ref, messageIdx: 1 });
        this.log('info', `${entry.ref}: controllo ${etichetta}`);

        try {
          const opened = entry.tipo === 'gruppo' ? await this.openGroup(entry.url) : await this.openChat(entry.numero);
          if (!opened) throw new Error('chat non trovata');
          await this.sleep(rnd(400, 900));
          const { risposte, reazioni, letturaReazioniOk } = await this.leggiStatoChat();
          const contatto = entry.tipo === 'gruppo' ? null : this.eContatto(await this.leggiNomeChat(), entry.numero);

          const bits = [];
          if (risposte > 0) bits.push(`${risposte} risposta/e`);
          if (!letturaReazioniOk) bits.push('reazioni non leggibili');
          else if (reazioni > 0) bits.push(`${reazioni} reazione/i`);
          if (contatto === true) bits.push('contatto salvato');

          if (bits.length) this.log('ok', `${entry.ref}: ${bits.join(', ')}`);
          else this.log('info', `${entry.ref}: nessuna risposta`);

          if (contatto === true && entry.sheet && entry.sheetRef) {
            try {
              await this.paintColore(entry.sheet, entry.sheetRef, 'ocra');
            } catch (e) {
              if (e instanceof StopSignal) throw e;
              this.log('warn', `${entry.ref}: contatto riconosciuto ma colorazione fallita - ${e.message}`);
            }
          }

          risultati.push({
            ref: entry.ref, soggetto: etichetta, contatto,
            risposte, reazioni: letturaReazioniOk ? reazioni : null,
          });
          this.setStats({ sent: this.stats.sent + 1 });
        } catch (e) {
          if (e instanceof StopSignal) throw e;
          this.log('error', `${entry.ref}: ERRORE - ${e.message}`);
          this.setStats({ errors: this.stats.errors + 1 });
          risultati.push({ ref: entry.ref, soggetto: etichetta, errore: e.message });
          await this.wa.keyboard.press('Escape').catch(() => {});
        }

        if (i < todo.length - 1) await this.sleep(rnd(600, 1400));
      }
      this.log('ok', `Controllo finito su ${todo.length} voci.`);
      this.setStats({ current: '', currentRef: '' });
      this.setState('finished');
      return risultati;
    } catch (e) {
      if (e instanceof StopSignal) {
        this.log('warn', 'Controllo fermato.');
        this.setStats({ current: '', currentRef: '' });
        this.setState('stopped');
        return risultati;
      }
      this.setState('ready');
      throw e;
    }
  }

  // ----- pause "umane" -----
  async humanPause(sentCount) {
    const c = this.cfg;
    if (!this.nextLongBreakAt) this.nextLongBreakAt = Math.floor(rnd(c.longBreakEveryMin, c.longBreakEveryMax + 1));
    let s = rnd(c.delayMinSec, c.delayMaxSec);
    if (Math.random() < c.extraPauseChance) s += rnd(c.extraPauseMinSec, c.extraPauseMaxSec);
    if (sentCount >= this.nextLongBreakAt) {
      s += rnd(c.longBreakMinMin, c.longBreakMaxMin) * 60;
      this.nextLongBreakAt = sentCount + Math.floor(rnd(c.longBreakEveryMin, c.longBreakEveryMax + 1));
    }
    this.log('info', `Pausa di ${Math.round(s)} secondi prima del prossimo`);
    await this.idle(s * 1000);
  }

  // dopo stop/fine: svuota il testo rimasto nella chat
  async cleanupAfterRun() {
    this.stopped = false;
    this.paused = false;
    try {
      await this.wa.bringToFront();
      const c = this.wa.locator('footer [contenteditable="true"]').first();
      if (await c.isVisible({ timeout: 500 }).catch(() => false)) {
        await c.click({ timeout: 2000 }).catch(() => {});
        await this.wa.keyboard.press(`${MOD}+a`);
        await this.wa.keyboard.press('Delete');
      }
      await this.wa.keyboard.press('Escape');
    } catch (_) {}
  }

  // ----- invio -----
  // todoIniziale: elenco da readList() (puo' contenere entry "sheet" ancora da espandere).
  // messages: array di testi (piu' messaggi = alternati). limit: max invii.
  async run(todoIniziale, messages, limit = Infinity) {
    const msgs = messages.map((m) => String(m).replace(/\s+$/, '')).filter((m) => m.trim()).map((m) => m.split(/\r?\n/));
    if (!msgs.length) throw new Error('Scrivi almeno un messaggio.');
    if (!this.wa) throw new Error('Scheda WhatsApp Web non trovata.');

    this.stopped = false;
    this.paused = false;
    this.nextLongBreakAt = 0;
    this.setStats({ messageCount: msgs.length });
    this.setState('running');

    const done = this.loadDone();
    let sent = 0;
    const errLog = path.join(this.dataDir, 'errori.log');

    // Coda di lavoro: le entry "sheet" vengono espanse al loro turno, in modo che le
    // righe successive della lista (altri numeri/gruppi) restino nell'ordine scritto.
    let coda = [...todoIniziale];

    try {
      // Nell'invio pieno, prima di scrivere a chiunque, un giro veloce sulle voci "numero"
      // gia' presenti (non quelle dentro un foglio ancora da espandere) per vedere chi e'
      // gia' un contatto salvato: quelli vanno mandati per primi. Nel test veloce
      // ("Prova con 1") si salta: rallenterebbe la prova senza utilita'.
      if (limit === Infinity && coda.filter((t) => t.tipo === 'numero').length > 1) {
        const contattiMap = await this.identificaContatti(coda);
        const contatti = [];
        const altri = [];
        for (const t of coda) {
          if (t.tipo === 'numero' && contattiMap.get(t.key) === true) contatti.push(t);
          else altri.push(t);
        }
        coda = contatti.concat(altri);
        this.setState('running');
      }

      let i = 0;
      while (i < coda.length && sent < limit) {
        await this.gate();
        const entry = coda[i];

        if (entry.tipo === 'sheet') {
          this.setStats({ current: entry.url, currentRef: entry.ref, messageIdx: 0 });
          this.log('info', `${entry.ref}: apro il foglio ${entry.url}`);
          const sheet = await this.apriOTrovaFoglio(entry.url);
          this.log('info', `${entry.ref}: seleziona le celle da inviare nel foglio, poi premi «Continua».`);
          await this.aspettaContinua(entry.ref);
          const espanse = await this.leggiSelezioneFoglio(sheet, entry.url, true);
          coda.splice(i, 1, ...espanse);
          continue; // rielabora da qui: ora coda[i] e' la prima entry espansa (o si passa oltre se vuota)
        }

        // Modalita' "estrai numeri su foglio": invece di scrivere al gruppo, ne legge
        // i partecipanti e li scrive su un Google Sheet. Non conta come messaggio
        // inviato (non tocca "sent"/msgIdx) e non entra nella rotazione dei messaggi.
        if (entry.tipo === 'gruppo' && this.cfg.modalitaGruppi === 'estrai') {
          this.setStats({ current: entry.url, currentRef: entry.ref, messageIdx: 0 });
          try {
            const partecipanti = await this.estraiPartecipantiGruppo(entry.url);
            if (!partecipanti.length) {
              this.log('warn', `${entry.ref}: nessun partecipante trovato, salto.`);
            } else {
              const sheetUrl = this.cfg.sheetEstrazione;
              if (!sheetUrl) throw new Error('nessun foglio Google indicato per l\'estrazione');
              const sheet = await this.apriOTrovaFoglio(sheetUrl);
              this.log('info', `${entry.ref}: seleziona la cella di partenza nel foglio per questo gruppo, poi premi «Continua».`);
              await this.aspettaContinua(entry.ref);
              const range = await this.selectionRange(sheet);
              if (!range) throw new Error('cella di partenza non riconosciuta nel foglio (seleziona una singola cella, es. B2)');
              const startRef = numToCol(range.c1) + range.r1;
              await this.scriviPartecipantiSuFoglio(sheet, startRef, partecipanti);
              if (entry.key) { done.add(entry.key); this.saveDone(done); }
            }
          } catch (e) {
            if (e instanceof StopSignal) throw e;
            this.log('error', `${entry.ref}: ERRORE estrazione - ${e.message}`);
            fs.appendFileSync(errLog, `${new Date().toISOString()} ${entry.ref} ${entry.url} ${e.message}\n`);
          }
          i++;
          continue;
        }

        const number = entry.tipo === 'numero' ? entry.numero : null;
        const msgIdx = sent % msgs.length;
        const left = Math.max(0, Math.min(coda.length - i, limit === Infinity ? Infinity : limit - sent));
        const restaMs = this.estRemainingMs(left);
        const etichetta = entry.tipo === 'gruppo' ? entry.url : '+' + number;
        this.setStats({
          current: etichetta, currentRef: entry.ref, messageIdx: msgIdx + 1,
          estTotalMs: restaMs, endAt: Date.now() + restaMs,
        });
        this.log('info', `${entry.ref}: invio a ${etichetta} (messaggio ${msgIdx + 1}/${msgs.length})`);

        let ok = false;
        let saltato = false;
        let contatto = null;
        const tInvio = Date.now();
        try {
          const esito = await this.sendWhatsApp(entry, msgs[msgIdx]);
          contatto = esito.contatto;
          saltato = esito.saltato;
          if (saltato) {
            // e' un contatto salvato e l'opzione "contattiSalvati" e' 'salta': non ho
            // scritto ne' inviato nulla. Non segno ne' come fatto ne' come inviato,
            // cosi' resta disponibile per un giro successivo (es. se l'opzione cambia).
            this.log('warn', `${entry.ref}: saltato, ${etichetta} e' gia' un contatto salvato`);
          } else {
            if (entry.key) { done.add(entry.key); this.saveDone(done); }
            sent++;
            ok = true;
            this.setStats({ sent });
          }
        } catch (e) {
          if (e instanceof StopSignal) throw e;
          this.log('error', `${entry.ref}: ERRORE - ${e.message}`);
          fs.appendFileSync(errLog, `${new Date().toISOString()} ${entry.ref} ${etichetta} ${e.message}\n`);
          this.setStats({ errors: this.stats.errors + 1 });
          await this.wa.keyboard.press('Escape').catch(() => {});
        }
        this.sendTimes.push(Date.now() - tInvio);
        if (this.sendTimes.length > 20) this.sendTimes.shift();

        // colorazione: solo per le entry che vengono da un foglio (sheet + sheetRef).
        // verde = invio normale, ocra = il numero e' un contatto salvato su WhatsApp.
        // Se e' stato saltato (contatto, invio escluso) la cella resta cosi' com'e'.
        if (ok && entry.sheet && entry.sheetRef) {
          const colore = contatto === true ? 'ocra' : 'verde';
          try {
            await this.paintColore(entry.sheet, entry.sheetRef, colore);
            const fatto = await this.cellIsColore(entry.sheet, entry.sheetRef, colore);
            if (fatto === false) throw new Error(`la cella non risulta ${colore} dopo la colorazione`);
            this.log('ok', `${entry.ref}: inviato e colorato (${colore}${contatto === true ? ', contatto' : ''})`);
          } catch (e) {
            if (e instanceof StopSignal) throw e;
            this.log('warn', `${entry.ref}: messaggio inviato ma colorazione fallita - ${e.message}`);
            fs.appendFileSync(errLog, `${new Date().toISOString()} ${entry.ref} ${etichetta} COLORE: ${e.message}\n`);
          }
        }

        i++;
        const last = i >= coda.length || sent >= limit;
        if (!last) await this.humanPause(sent);
      }
      await this.cleanupAfterRun();
      this.log('ok', `Finito. Messaggi inviati: ${sent}`);
      this.setStats({ current: '', currentRef: '', nextAt: 0, endAt: 0, estTotalMs: 0 });
      this.setState('finished');
    } catch (e) {
      await this.cleanupAfterRun();
      if (e instanceof StopSignal) {
        this.log('warn', `Fermato. Messaggi inviati: ${sent}`);
        this.setStats({ current: '', currentRef: '', nextAt: 0, endAt: 0 });
        this.setState('stopped');
        return;
      }
      this.setState('ready');
      throw e;
    }
  }
}

module.exports = {
  Bot, StopSignal, DEFAULTS,
  _test: { parseRange, parseHtmlTable, isGreenColor, isOcraColor, numToCol, colToNum, toRGB, classificaRiga, normalizeNumber, RE_SHEET },
};
