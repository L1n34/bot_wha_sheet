'use strict';
// Logica del bot: legge i numeri selezionati nel Google Sheet, scrive su WhatsApp Web, colora le celle.
// Si collega a un browser Chromium già aperto (porta di debug) con le schede Google Sheet e WhatsApp Web.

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

class Bot {
  constructor(opts = {}) {
    this.dataDir = opts.dataDir || process.cwd();
    this.cfg = { ...DEFAULTS, ...(opts.config || {}) };
    this.onLog = opts.onLog || (() => {});
    this.onStats = opts.onStats || (() => {});
    this.onState = opts.onState || (() => {});
    this.state = 'idle';
    this.stats = this._emptyStats();
    this.paused = false;
    this.stopped = false;
    this.browser = null;
    this.context = null;
    this.sheet = null;
    this.wa = null;
    this.nextLongBreakAt = 0;
    this.sendTimes = [];
    this.greenSourceRef = null;
    this.greenSourceColor = null;
    this.ocraSourceRef = null;
    this.ocraSourceColor = null;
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
  // durata media di un invio: misurata sugli invii gia' fatti, altrimenti stima iniziale
  avgSendMs() {
    if (!this.sendTimes.length) return this.cfg.scrittura === 'incolla' ? 8000 : 14000;
    return this.sendTimes.reduce((a, b) => a + b, 0) / this.sendTimes.length;
  }
  // durata media della pausa fra due contatti, calcolata dalle impostazioni
  avgPauseMs() {
    const c = this.cfg;
    const base = (c.delayMinSec + c.delayMaxSec) / 2;
    const extra = c.extraPauseChance * ((c.extraPauseMinSec + c.extraPauseMaxSec) / 2);
    const ogni = (c.longBreakEveryMin + c.longBreakEveryMax) / 2;
    const lunga = ogni > 0 ? (((c.longBreakMinMin + c.longBreakMaxMin) / 2) * 60) / ogni : 0;
    return (base + extra + lunga) * 1000;
  }
  // tempo stimato per n contatti ancora da fare (invii + pause fra uno e l'altro)
  estRemainingMs(n) {
    if (n <= 0) return 0;
    return n * this.avgSendMs() + (n - 1) * this.avgPauseMs();
  }

  // ----- controllo -----
  pause() { if (this.state === 'running') { this.paused = true; this.setState('paused'); this.log('info', 'Pausa richiesta: si ferma dopo il messaggio in corso.'); } }
  resume() { if (this.paused) { this.paused = false; this.setState('running'); this.log('info', 'Ripreso.'); } }
  stop() { this.stopped = true; this.paused = false; }
  clearStop() { this.stopped = false; this.paused = false; }

  // attesa non sospendibile (dentro un invio): controlla solo lo stop
  async sleep(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (this.stopped) throw new StopSignal();
      await rawSleep(Math.min(200, end - Date.now()));
    }
    if (this.stopped) throw new StopSignal();
  }

  // attesa tra un contatto e il successivo: si può mettere in pausa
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
      this.browser = null; this.context = null; this.sheet = null; this.wa = null;
    });
    this.context = this.browser.contexts()[0];
    await this.context
      .grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://docs.google.com' })
      .catch(() => {});
    return true;
  }

  async status() {
    const s = { browser: false, wa: false, sheet: false };
    if (!this.browser || !this.browser.isConnected()) return s;
    s.browser = true;
    try {
      const pages = this.context.pages();
      this.sheet = pages.find((p) => p.url().includes('docs.google.com/spreadsheets')) || null;
      this.wa = pages.find((p) => p.url().includes('web.whatsapp.com')) || null;
      if (this.wa) s.wa = (await this.wa.locator('#pane-side, [data-icon="new-chat-outline"]').count()) > 0;
      if (this.sheet) s.sheet = (await this.sheet.locator(NAME_BOX).count()) > 0;
    } catch { /* pagina in caricamento */ }
    return s;
  }

  async disconnect() {
    try { if (this.browser) await this.browser.close(); } catch { /* già chiuso */ }
    this.browser = null; this.context = null; this.sheet = null; this.wa = null;
  }

  // ----- Google Sheets -----
  async gotoCell(ref) {
    await this.sheet.bringToFront();
    const nameBox = this.sheet.locator(NAME_BOX).first();
    for (let tentativo = 0; tentativo < 2; tentativo++) {
      await nameBox.click({ timeout: 10000 });
      await this.sleep(150);
      await this.sheet.keyboard.press(`${MOD}+a`);
      await this.sheet.keyboard.type(ref);
      await this.sheet.keyboard.press('Enter');
      await this.sleep(500);
      // controllo che il foglio sia davvero sulla cella chiesta
      const ora = (await nameBox.inputValue({ timeout: 4000 }).catch(() => null));
      if (ora === null) return; // non riesco a leggerla: vado avanti comunque
      const v = ora.toUpperCase().replace(/\$/g, '');
      if (v === ref.toUpperCase() || v.startsWith(ref.toUpperCase().split(':')[0])) return;
    }
    throw new Error(`non riesco a spostarmi sulla cella ${ref} nel foglio`);
  }

  async readCellText(ref) {
    await this.gotoCell(ref);
    const bar = this.sheet.locator('#t-formula-bar-input .cell-input, #t-formula-bar-input').first();
    return ((await bar.innerText({ timeout: 5000 })) || '').trim();
  }

  // copia la selezione e legge l'HTML dagli appunti (valori + colori di sfondo); null se non disponibile
  async copySelectionAsMatrix() {
    try {
      await this.sheet.bringToFront();
      await this.sheet.keyboard.press(`${MOD}+c`);
      await this.sleep(700);
      const html = await this.sheet.evaluate(async () => {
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

  async selectionRange() {
    await this.sheet.bringToFront();
    const nameBox = this.sheet.locator(NAME_BOX).first();
    return parseRange(await nameBox.inputValue({ timeout: 10000 }));
  }

  // ----- colorazione della cella -----
  // Trova il secchiello "Colore riempimento" leggendo gli attributi dentro la pagina:
  // niente selettori CSS, cosi' funziona con qualsiasi lingua e qualsiasi browser.
  async findFillButton() {
    return await this.sheet
      .evaluate(() => {
        const re = /riempimento|fill ?color|relleno|remplissage|llfarbe|preenchimento|achtergrondkleur/i;
        const candidati = [];
        for (const e of document.querySelectorAll('[role="button"],button,[aria-label],[data-tooltip],[id]')) {
          const id = e.id || '';
          const txt = id + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('data-tooltip') || '');
          if (!re.test(txt) && !/fillcolor/i.test(id)) continue;
          const r = e.getBoundingClientRect();
          if (r.width < 8 || r.height < 8) continue;
          // scarto gli elementi del tutto fuori schermo, ma non quelli parzialmente coperti
          if (r.bottom <= 0 || r.top >= window.innerHeight) continue;
          const cx = Math.round(r.left + r.width / 2);
          const cy = Math.round(r.top + r.height / 2);
          // controllo che il punto centrale sia davvero cliccabile: se lo copre un popup, elementFromPoint restituisce
          // un figlio di quel popup, non del bottone. Preferisco quello davvero cliccabile ora.
          let cliccabile = false;
          try {
            const top = document.elementFromPoint(cx, cy);
            cliccabile = !!top && (top === e || e.contains(top) || top.contains(e));
          } catch (_) {}
          candidati.push({ x: cx, y: cy, cliccabile, top: r.top });
        }
        if (!candidati.length) return null;
        // preferisco un candidato cliccabile; tra pari scelgo quello piu' in basso (nel popup overflow aperto).
        candidati.sort((a, b) => (b.cliccabile - a.cliccabile) || (b.top - a.top));
        return { x: candidati[0].x, y: candidati[0].y };
      })
      .catch(() => null);
  }

  // Apre il menu "Altro" della barra, se il secchiello e' nascosto perche' la finestra e' stretta.
  async openOverflow() {
    const p = await this.sheet
      .evaluate(() => {
        const re = /^(altro|more|m.s|plus|mehr)$|altre opzioni|more items|altri elementi|overflow/i;
        // limite dinamico: la toolbar di Sheets sta sempre nella meta' alta della finestra,
        // ma con barre dei preferiti o zoom browser puo' arrivare oltre 320 px.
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
    await this.sheet.mouse.click(p.x, p.y);
    await this.sleep(600);
    return true;
  }

  // Nella tavolozza aperta sotto il secchiello cerca la pastiglia del colore voluto.
  // Cerca per colore, non per nome, e resta vicino al pulsante per non pescare altri verdi della pagina.
  async findSwatch(btn, target) {
    return await this.sheet
      .evaluate(
        ({ b, t }) => {
          let best = null;
          let bestD = 1e9;
          let colorate = 0;
          // limiti permissivi: con zoom del browser o schermi piccoli la tavolozza puo' essere piu' lontana
          // dal bottone cliccato, e le pastiglie leggermente piu' grandi.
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

  // Elenca i pulsanti della barra: serve se proprio non si trova il secchiello.
  async dumpToolbar() {
    return await this.sheet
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
  async paintColoreByFormat(ref, sourceRef) {
    if (!sourceRef || sourceRef === ref) return false;
    await this.gotoCell(sourceRef);
    await this.sheet.keyboard.press(`${MOD}+c`);
    await this.sleep(500);
    await this.gotoCell(ref);
    await this.sheet.keyboard.press(`${MOD}+Alt+v`);
    await this.sleep(800);
    await this.sheet.keyboard.press('Escape').catch(() => {});
    return true;
  }
  // compatibilita'
  async paintGreenByFormat(ref) { return this.paintColoreByFormat(ref, this.greenSourceRef); }

  // colore: 'verde' (invio normale) oppure 'ocra' (il numero e' un contatto salvato su WhatsApp).
  async paintColore(ref, colore) {
    await this.gotoCell(ref);
    // uso lo stesso colore delle celle gia' marcate nel foglio, se l'ho letto, altrimenti un default
    const target = colore === 'ocra'
      ? (this.ocraSourceColor || COLORE_OCRA_DEFAULT)
      : (this.greenSourceColor || COLORE_VERDE_DEFAULT);
    const sourceRef = colore === 'ocra' ? this.ocraSourceRef : this.greenSourceRef;

    let btn = await this.findFillButton();
    if (!btn && (await this.openOverflow())) btn = await this.findFillButton();
    if (btn) {
      await this.sheet.mouse.click(btn.x, btn.y);
      await this.sleep(700);
      const sw = await this.findSwatch(btn, target);
      if (sw) {
        await this.sheet.mouse.click(sw.x, sw.y);
        await this.sleep(700);
        return;
      }
      await this.sheet.keyboard.press('Escape').catch(() => {});
      this.log('warn', 'secchiello trovato ma tavolozza non riconosciuta, provo col copia-formato');
    }

    if (await this.paintColoreByFormat(ref, sourceRef)) {
      if ((await this.cellIsColore(ref, colore)) === true) return;
    }

    const barra = (await this.dumpToolbar()) || [];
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
  async paintGreen(ref) { return this.paintColore(ref, 'verde'); }

  async cellIsColore(ref, colore) {
    await this.gotoCell(ref);
    const m = await this.copySelectionAsMatrix();
    if (!m || !m[0] || !m[0][0]) return null;
    return colore === 'ocra' ? isOcraColor(m[0][0].bg) : isGreenColor(m[0][0].bg);
  }
  // compatibilita'
  async cellIsGreen(ref) { return this.cellIsColore(ref, 'verde'); }

  // Il numero deve avere il prefisso internazionale: +39... oppure 0039...
  // Senza prefisso non si invia: nessun prefisso viene aggiunto da solo.
  normalizeNumber(raw) {
    const s = String(raw || '').replace(/[^\d+]/g, '');
    if (s.startsWith('+')) return s.slice(1).replace(/\D/g, '');
    if (s.startsWith('00')) return s.slice(2).replace(/\D/g, '');
    return '';
  }

  // Spiega perche' un numero non va bene, per scriverlo nel registro.
  motivoNumero(raw) {
    const t = String(raw || '').trim();
    if (!t.replace(/\D/g, '')) return "non e' un numero";
    const s = t.replace(/[^\d+]/g, '');
    if (!s.startsWith('+') && !s.startsWith('00')) return 'manca il prefisso internazionale (scrivi +39 ... oppure 0039 ...)';
    return 'numero troppo corto';
  }

  loadDone() {
    try { return new Set(JSON.parse(fs.readFileSync(path.join(this.dataDir, 'fatti.json'), 'utf8'))); }
    catch { return new Set(); }
  }
  saveDone(set) { fs.writeFileSync(path.join(this.dataDir, 'fatti.json'), JSON.stringify([...set], null, 2)); }

  // Legge la selezione corrente nel foglio e prepara l'elenco delle celle da lavorare.
  // soloDaFare=true (default): salta celle gia' verdi o gia' segnate come
  // inviate, cioe' il comportamento usato per l'invio vero e proprio.
  // soloDaFare=false: prende tutti i numeri validi della selezione, verdi
  // o no, gia' fatti o no - usato dal controllo risposte, che deve poter
  // ricontrollare anche chi e' gia' stato contattato.
  async readSelection(soloDaFare = true) {
    if (!this.sheet) throw new Error('Scheda Google Sheet non trovata');
    this.stopped = false;
    this.paused = false;
    this.setState('reading');
    try {
      let range = await this.selectionRange();
      const gid0 = (this.sheet.url().match(/gid=(\d+)/) || [])[1] || '0';
      const lr = this.lastRange;
      if (range && lr && lr.gid === gid0 && range.c1 === range.c2 && range.r1 === range.r2 &&
          range.c1 >= lr.c1 && range.c1 <= lr.c2 && range.r1 >= lr.r1 && range.r1 <= lr.r2) {
        this.log('info', 'Ripristino la selezione precedente ' + numToCol(lr.c1) + lr.r1 + ':' + numToCol(lr.c2) + lr.r2);
        range = { c1: lr.c1, c2: lr.c2, r1: lr.r1, r2: lr.r2 };
        await this.gotoCell(numToCol(lr.c1) + lr.r1 + ':' + numToCol(lr.c2) + lr.r2);
      }
      if (range) this.lastRange = { ...range, gid: gid0 };
      if (!range) throw new Error('Selezione non riconosciuta: nel foglio seleziona un\'area di celle (es. A2:A20).');
      if (range.r2 - range.r1 > 5000 || range.c2 - range.c1 > 50) throw new Error('Selezione troppo grande.');

      const gid = (this.sheet.url().match(/gid=(\d+)/) || [])[1] || '0';
      const matrix = await this.copySelectionAsMatrix();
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
            text = await this.readCellText(ref);
          }
          if (!text) { c.skippedEmpty++; continue; }
          // Verde = messaggio gia' partito: si salta, come prima. L'ocra invece significa solo
          // "e' un contatto gia' individuato" (puo' arrivare anche da «Controlla risposte» senza
          // aver scritto nulla): non va saltato qui, altrimenti un invio vero non partirebbe mai
          // per chi e' gia' stato marcato come contatto. Se il messaggio era gia' stato inviato
          // davvero, a saltarlo ci pensa comunque il registro «done» qui sotto.
          if (soloDaFare && matrix && isGreenColor(bg)) {
            c.skippedGreen++;
            if (!this.greenSourceRef) { this.greenSourceRef = ref; this.greenSourceColor = toRGB(bg); }
            continue;
          }
          if (matrix && isOcraColor(bg) && !this.ocraSourceRef) {
            this.ocraSourceRef = ref;
            this.ocraSourceColor = toRGB(bg);
          }
          const number = this.normalizeNumber(text);
          if (!number || number.length < 8) {
            c.skippedInvalid++;
            const perche = this.motivoNumero(text);
            this.log('error', `${ref}: ${perche} -> ${text}`);
            try { fs.appendFileSync(path.join(this.dataDir, 'errori.log'), `${new Date().toISOString()} ${ref} ${text} ${perche}\n`); } catch (_) {}
            continue;
          }
          const key = `${gid}:${ref}:${number}`;
          if (soloDaFare && done.has(key)) { c.skippedDone++; continue; }
          todo.push({ ref, number, key });
        }
      }

      const rangeText = `${numToCol(range.c1)}${range.r1}:${numToCol(range.c2)}${range.r2}`;
      this.log('info', `Selezione ${rangeText}: da inviare ${todo.length}, già verdi ${c.skippedGreen}, già fatti ${c.skippedDone}, vuote ${c.skippedEmpty}, non valide ${c.skippedInvalid}`);
      this.setStats({ ...this._emptyStats(), ...c, total: todo.length, rangeText, estTotalMs: this.estRemainingMs(todo.length) });
      this.setState('ready');
      return todo;
    } catch (e) {
      this.setState('ready');
      throw e;
    }
  }

  // ----- WhatsApp Web -----
  async composerVisible(ms) {
    try { await this.wa.locator(COMPOSER).first().waitFor({ state: 'visible', timeout: ms }); return true; }
    catch { return false; }
  }

  // scrive come una persona: carattere per carattere, velocità variabile, piccole esitazioni
  // Imposta come viene scritto il messaggio: 'umano' oppure 'incolla'.
  setScrittura(v) { this.cfg.scrittura = v === 'incolla' ? 'incolla' : 'umano'; }

  async typeLines(lines) {
    const wa = this.wa;
    await this.sleep(rnd(250, 700));

    // Incolla: il testo compare tutto insieme, come un copia e incolla.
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
  eContatto(nome, numero) {
    if (!nome) return null;
    const soloCifre = nome.replace(/[^\d]/g, '');
    const cifreNumero = String(numero).replace(/[^\d]/g, '');
    if (soloCifre.length >= 6 && cifreNumero.slice(-soloCifre.length) === soloCifre) return false;
    return true;
  }

  // Apre ogni chat della lista solo per vedere se il numero e' gia' un contatto
  // salvato su WhatsApp (nome vero in cima alla chat) o solo un numero senza nome,
  // senza scrivere ne' inviare nulla. Ritorna una Map key -> true/false/null.
  async identificaContatti(todo) {
    this.stopped = false;
    this.paused = false;
    this.setState('running');
    this.log('info', `Controllo chi e' gia' un contatto salvato (${todo.length} numeri)...`);

    const mappa = new Map();
    for (let i = 0; i < todo.length; i++) {
      await this.gate();
      const { ref, number, key } = todo[i];
      this.setStats({ current: '+' + number, currentRef: ref });
      try {
        const opened = await this.openChat(number);
        if (!opened) { mappa.set(key, null); continue; }
        await this.sleep(rnd(250, 500));
        const nome = await this.leggiNomeChat();
        mappa.set(key, this.eContatto(nome, number));
      } catch (e) {
        if (e instanceof StopSignal) throw e;
        mappa.set(key, null);
      }
    }
    const nContatti = [...mappa.values()].filter((v) => v === true).length;
    this.log('info', `Contatti gia' salvati: ${nContatti} su ${todo.length}. Quelli vanno prima.`);
    return mappa;
  }

  // Ritorna true/false/null a seconda che il numero risulti un contatto salvato
  // (letto dal nome in cima alla chat appena aperta), usato per scegliere il colore.
  async sendWhatsApp(number, lines) {
    const wa = this.wa;
    const opened = await this.openChat(number);
    if (!opened) throw new Error('chat non aperta (numero non trovato su WhatsApp?)');
    const contatto = this.eContatto(await this.leggiNomeChat(), number);

    await wa.locator(COMPOSER).first().click();
    await this.typeLines(lines);
    const before = await wa.locator('div.message-out').count();
    // controllo che il testo sia davvero nella casella prima di premere invio
    const pieno = await wa
      .evaluate(() => {
        const c = document.querySelector('footer [contenteditable="true"]');
        return !!c && c.innerText.replace(/[\u200b\s]/g, '') !== '';
      })
      .catch(() => true);
    if (!pieno) throw new Error('il testo non e\' finito nella casella del messaggio');

    await wa.keyboard.press('Enter');

    // il messaggio e' partito se la casella si svuota, oppure se compare un nuovo messaggio in uscita
    const partito = await wa
      .waitForFunction(
        (n) => {
          const c = document.querySelector('footer [contenteditable="true"]');
          const vuota = !!c && c.innerText.replace(/[\u200b\s]/g, '') === '';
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

    return contatto;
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

  // Scorre la lista di numeri (stessa forma di readSelection: {ref, number, key})
  // e dice per ciascuno se ha risposto o reagito, senza scrivere o inviare nulla.
  // Ne approfitta anche per vedere chi e' gia' un contatto salvato e colorare la
  // cella di ocra: solo il controllo e il colore, nessun messaggio parte e nessuna
  // cella viene segnata come "gia' inviata" nel registro.
  async checkReplies(todo) {
    this.stopped = false;
    this.paused = false;
    this.setState('running');
    this.setStats({ messageCount: 1, sent: 0, errors: 0 });

    const risultati = [];
    try {
      for (let i = 0; i < todo.length; i++) {
        await this.gate();
        const { ref, number, key } = todo[i];
        this.setStats({ current: '+' + number, currentRef: ref, messageIdx: 1 });
        this.log('info', `${ref}: controllo +${number}`);

        try {
          const opened = await this.openChat(number);
          if (!opened) throw new Error('chat non trovata');
          await this.sleep(rnd(400, 900));
          const { risposte, reazioni, letturaReazioniOk } = await this.leggiStatoChat();
          const contatto = this.eContatto(await this.leggiNomeChat(), number);

          const bits = [];
          if (risposte > 0) bits.push(`${risposte} risposta/e`);
          if (!letturaReazioniOk) bits.push('reazioni non leggibili');
          else if (reazioni > 0) bits.push(`${reazioni} reazione/i`);
          if (contatto === true) bits.push('contatto salvato');

          if (bits.length) this.log('ok', `${ref}: ${bits.join(', ')}`);
          else this.log('info', `${ref}: nessuna risposta`);

          if (contatto === true) {
            try {
              await this.paintColore(ref, 'ocra');
            } catch (e) {
              if (e instanceof StopSignal) throw e;
              this.log('warn', `${ref}: contatto riconosciuto ma colorazione fallita - ${e.message}`);
            }
          }

          risultati.push({
            ref, number, contatto,
            risposte, reazioni: letturaReazioniOk ? reazioni : null,
          });
          this.setStats({ sent: this.stats.sent + 1 });
        } catch (e) {
          if (e instanceof StopSignal) throw e;
          this.log('error', `${ref}: ERRORE - ${e.message}`);
          this.setStats({ errors: this.stats.errors + 1 });
          risultati.push({ ref, number, errore: e.message });
          await this.wa.keyboard.press('Escape').catch(() => {});
        }

        if (i < todo.length - 1) await this.sleep(rnd(600, 1400));
      }
      this.log('ok', `Controllo finito su ${todo.length} numeri.`);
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

  // dopo stop/fine: svuota il testo rimasto nella chat e rimette la selezione originale nel foglio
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
    try {
      const r = this.lastRange;
      if (r) await this.gotoCell(numToCol(r.c1) + r.r1 + ':' + numToCol(r.c2) + r.r2);
    } catch (_) {}
  }

  // ----- invio -----
  // todo: elenco da readSelection(); messages: array di testi (più messaggi = alternati); limit: max invii
  async run(todo, messages, limit = Infinity) {
    const msgs = messages.map((m) => String(m).replace(/\s+$/, '')).filter((m) => m.trim()).map((m) => m.split(/\r?\n/));
    if (!msgs.length) throw new Error('Scrivi almeno un messaggio.');
    if (!this.wa || !this.sheet) throw new Error('Schede WhatsApp Web / Google Sheet non trovate.');

    this.stopped = false;
    this.paused = false;
    this.nextLongBreakAt = 0;
    this.setStats({ messageCount: msgs.length });
    this.setState('running');

    const done = this.loadDone();
    let sent = 0;
    const errLog = path.join(this.dataDir, 'errori.log');

    try {
      // Nell'invio pieno, prima di scrivere a chiunque, un giro veloce per vedere chi e'
      // gia' un contatto salvato: quelli vanno mandati per primi. Nel test veloce
      // ("Prova con 1") si salta: rallenterebbe la prova senza utilita'.
      if (limit === Infinity && todo.length > 1) {
        const contattiMap = await this.identificaContatti(todo);
        const contatti = todo.filter((t) => contattiMap.get(t.key) === true);
        const altri = todo.filter((t) => contattiMap.get(t.key) !== true);
        todo = contatti.concat(altri);
        this.setState('running');
      }

      for (let i = 0; i < todo.length && sent < limit; i++) {
        await this.gate();
        const { ref, number, key } = todo[i];
        const msgIdx = i % msgs.length;
        const left = Math.max(0, Math.min(todo.length - i, limit === Infinity ? Infinity : limit - sent));
        const restaMs = this.estRemainingMs(left);
        this.setStats({
          current: '+' + number, currentRef: ref, messageIdx: msgIdx + 1,
          estTotalMs: restaMs, endAt: Date.now() + restaMs,
        });
        this.log('info', `${ref}: invio a +${number} (messaggio ${msgIdx + 1}/${msgs.length})`);

        let ok = false;
        let contatto = null;
        const tInvio = Date.now();
        try {
          contatto = await this.sendWhatsApp(number, msgs[msgIdx]);
          done.add(key);
          this.saveDone(done);
          sent++;
          ok = true;
          this.setStats({ sent });
        } catch (e) {
          if (e instanceof StopSignal) throw e;
          this.log('error', `${ref}: ERRORE - ${e.message}`);
          fs.appendFileSync(errLog, `${new Date().toISOString()} ${ref} ${number} ${e.message}\n`);
          this.setStats({ errors: this.stats.errors + 1 });
          await this.wa.keyboard.press('Escape').catch(() => {});
        }
        this.sendTimes.push(Date.now() - tInvio);
        if (this.sendTimes.length > 20) this.sendTimes.shift();

        if (ok) {
          const colore = contatto === true ? 'ocra' : 'verde';
          try {
            await this.paintColore(ref, colore);
            const fatto = await this.cellIsColore(ref, colore);
            if (fatto === false) throw new Error(`la cella non risulta ${colore} dopo la colorazione`);
            this.log('ok', `${ref}: inviato e colorato (${colore}${contatto === true ? ', contatto' : ''})`);
          } catch (e) {
            if (e instanceof StopSignal) throw e;
            this.log('warn', `${ref}: messaggio inviato ma colorazione fallita - ${e.message}`);
            fs.appendFileSync(errLog, `${new Date().toISOString()} ${ref} ${number} COLORE: ${e.message}\n`);
          }
        }

        const last = i === todo.length - 1 || sent >= limit;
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
  _test: { parseRange, parseHtmlTable, isGreenColor, numToCol, colToNum, toRGB },
};
