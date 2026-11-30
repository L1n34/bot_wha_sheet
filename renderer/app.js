'use strict';

const $ = (id) => document.getElementById(id);
const MAX_MSG = 9;

const els = {
  sheetUrl: $('sheetUrl'), browserSel: $('browserSel'), pickBtn: $('pickBtn'), openBtn: $('openBtn'),
  chipBrowser: $('chipBrowser'), chipWa: $('chipWa'), chipSheet: $('chipSheet'),
  msgList: $('msgList'), addMsg: $('addMsg'),
  cTotal: $('cTotal'), cSent: $('cSent'), cErr: $('cErr'), cGreen: $('cGreen'), cDone: $('cDone'),
  barFill: $('barFill'), barText: $('barText'), rangeText: $('rangeText'),
  nowText: $('nowText'), countdown: $('countdown'),
  pausaSlider: $('pausaSlider'), pausaHint: $('pausaHint'),
  scritturaSel: $('scritturaSel'), scritturaHint: $('scritturaHint'),
  expMsg: $('expMsg'), impMsg: $('impMsg'),
  updBox: $('updBox'), updTesto: $('updTesto'), updNote: $('updNote'), updDopo: $('updDopo'), updVai: $('updVai'), etaText: $('etaText'), endText: $('endText'),
  startBtn: $('startBtn'), testBtn: $('testBtn'), pauseBtn: $('pauseBtn'), stopBtn: $('stopBtn'),
  log: $('log'), clearLog: $('clearLog'), dataBtn: $('dataBtn'), statePill: $('statePill'),
};

let state = 'idle';
let status = { browser: false, wa: false, sheet: false };
let stats = { nextAt: 0 };
let browsers = [];
let customBrowser = ''; // percorso scelto a mano
let browserOpening = false;
let saveTimer = null;

const STATE_LABEL = {
  idle: ['In attesa', 'pill-idle'],
  ready: ['Pronto', 'pill-ready'],
  reading: ['Lettura selezione…', 'pill-ready'],
  running: ['Invio in corso', 'pill-running'],
  paused: ['In pausa', 'pill-paused'],
  finished: ['Completato', 'pill-done'],
  stopped: ['Fermato', 'pill-stop'],
};

// ---------- messaggi ----------
function messageValues() {
  return [...els.msgList.querySelectorAll('textarea')].map((t) => t.value);
}
function renderMessages(values) {
  els.msgList.innerHTML = '';
  values.forEach((v, i) => {
    const wrap = document.createElement('div');
    wrap.className = 'msg';
    const head = document.createElement('div');
    head.className = 'mh';
    const lab = document.createElement('span');
    lab.textContent = 'Messaggio ' + (i + 1);
    head.appendChild(lab);
    if (values.length > 1) {
      const rm = document.createElement('button');
      rm.className = 'rm'; rm.type = 'button'; rm.textContent = 'Rimuovi';
      rm.addEventListener('click', () => {
        const vals = messageValues(); vals.splice(i, 1); renderMessages(vals); scheduleSave(); refresh();
      });
      head.appendChild(rm);
    }
    const ta = document.createElement('textarea');
    ta.value = v;
    ta.placeholder = 'Scrivi qui il messaggio…';
    ta.addEventListener('input', () => { scheduleSave(); refresh(); });
    wrap.appendChild(head); wrap.appendChild(ta);
    els.msgList.appendChild(wrap);
  });
  els.addMsg.style.display = values.length >= MAX_MSG ? 'none' : '';
}
els.addMsg.addEventListener('click', () => {
  const vals = messageValues(); vals.push(''); renderMessages(vals); scheduleSave(); refresh();
  const tas = els.msgList.querySelectorAll('textarea'); tas[tas.length - 1].focus();
});

// ---------- impostazioni ----------
function currentBrowserPath() {
  const v = els.browserSel.value;
  if (v === '__custom__') return customBrowser;
  return v; // '' = automatico oppure percorso
}
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    window.api.saveSettings({
      sheetUrl: els.sheetUrl.value.trim(),
      browserPath: currentBrowserPath(),
      pausa: Number(els.pausaSlider.value),
      scrittura: els.scritturaSel.value,
      messages: messageValues(),
    });
  }, 400);
}
els.sheetUrl.addEventListener('input', () => { scheduleSave(); refresh(); });
els.browserSel.addEventListener('change', scheduleSave);

function fillBrowsers(selectedPath) {
  els.browserSel.innerHTML = '';
  const auto = document.createElement('option');
  auto.value = ''; auto.textContent = browsers.length ? 'Automatico (' + browsers[0].name + ')' : 'Automatico';
  els.browserSel.appendChild(auto);
  browsers.forEach((b) => {
    const o = document.createElement('option'); o.value = b.path; o.textContent = b.name; els.browserSel.appendChild(o);
  });
  if (selectedPath && !browsers.some((b) => b.path === selectedPath)) {
    customBrowser = selectedPath;
    const o = document.createElement('option'); o.value = '__custom__'; o.textContent = selectedPath; els.browserSel.appendChild(o);
    els.browserSel.value = '__custom__';
  } else {
    els.browserSel.value = selectedPath || '';
  }
}
els.pickBtn.addEventListener('click', async () => {
  const p = await window.api.pickBrowser();
  if (!p) return;
  customBrowser = p;
  let opt = [...els.browserSel.options].find((o) => o.value === '__custom__');
  if (!opt) { opt = document.createElement('option'); opt.value = '__custom__'; els.browserSel.appendChild(opt); }
  opt.textContent = p;
  els.browserSel.value = '__custom__';
  scheduleSave();
});

// ---------- log ----------
function addLog({ t, level, text }) {
  const d = new Date(t);
  const hh = d.toLocaleTimeString('it-IT');
  const ln = document.createElement('div');
  ln.className = 'ln ' + (level || 'info');
  const ts = document.createElement('span'); ts.className = 't'; ts.textContent = hh;
  ln.appendChild(ts);
  ln.appendChild(document.createTextNode(text));
  els.log.appendChild(ln);
  while (els.log.childNodes.length > 800) els.log.removeChild(els.log.firstChild);
  els.log.scrollTop = els.log.scrollHeight;
}
function sysLog(level, text) { addLog({ t: Date.now(), level, text }); }
els.clearLog.addEventListener('click', () => { els.log.innerHTML = ''; });
els.dataBtn.addEventListener('click', () => window.api.openData());

// ---------- stato / contatori ----------
function setChip(el, on) { el.classList.toggle('on', !!on); }

function renderStats() {
  els.cTotal.textContent = stats.total || 0;
  els.cSent.textContent = stats.sent || 0;
  els.cErr.textContent = stats.errors || 0;
  els.cGreen.textContent = stats.skippedGreen || 0;
  els.cDone.textContent = stats.skippedDone || 0;
  const total = stats.total || 0;
  const progressed = (stats.sent || 0) + (stats.errors || 0);
  els.barFill.style.width = total ? Math.min(100, (progressed / total) * 100) + '%' : '0';
  els.barText.textContent = progressed + ' / ' + total;
  els.rangeText.textContent = stats.rangeText ? 'Selezione ' + stats.rangeText : '';
  renderEta();
  els.nowText.textContent = stats.current
    ? stats.current + ' (' + stats.currentRef + ') · msg ' + stats.messageIdx + '/' + stats.messageCount
    : '—';
}

// durata lunga in forma breve: 2h 35m / 45m / 2m
function dur(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m >= 60) return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
  return m + 'm';
}
const hhmm = (t) => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });

function renderEta() {
  if (state === 'paused') { els.etaText.textContent = 'Tempo stimato: in pausa'; els.endText.textContent = ''; return; }
  if (state === 'running' && stats.endAt > Date.now()) {
    els.etaText.textContent = 'Tempo stimato: ' + dur(stats.endAt - Date.now());
    els.endText.textContent = 'Fine prevista ' + hhmm(stats.endAt);
    return;
  }
  if (stats.estTotalMs) {
    els.etaText.textContent = 'Tempo stimato: ' + dur(stats.estTotalMs);
    els.endText.textContent = 'Fine prevista ' + hhmm(Date.now() + stats.estTotalMs);
    return;
  }
  els.etaText.textContent = 'Tempo stimato: —';
  els.endText.textContent = '';
}

function fmt(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}
setInterval(() => {
  renderEta();
  if (state === 'paused' && stats.nextAt) { els.countdown.textContent = 'in pausa'; return; }
  els.countdown.textContent = stats.nextAt && stats.nextAt > Date.now() ? fmt(stats.nextAt - Date.now()) : '—';
}, 250);

// Stessa formula del bot: dalla pausa media ricavo quanto dura in media un numero.
function stimaPerNumero(m) {
  const delayAvg = (m * 0.6 + m * 1.4) / 2;
  const extraAvg = 0.06 * ((m * 0.6 + m * 1.6) / 2);
  const lungaAvg = (((m / 25 + m / 12.5) / 2) * 60) / 32.5;
  return Math.round(14 + delayAvg + extraAvg + lungaAvg);
}
function renderPausa() {
  const m = Number(els.pausaSlider.value);
  els.pausaHint.textContent = `Pausa media ${m} s tra un numero e l'altro \u2014 circa ${stimaPerNumero(m)} s a numero`;
}
els.pausaSlider.addEventListener('input', () => { renderPausa(); scheduleSave(); });

function renderScrittura() {
  els.scritturaHint.textContent = els.scritturaSel.value === 'incolla'
    ? 'Il messaggio compare tutto in una volta: circa 8 secondi a invio invece di 14.'
    : 'Il messaggio viene battuto una lettera alla volta, con qualche esitazione.';
}
els.scritturaSel.addEventListener('change', () => { renderScrittura(); scheduleSave(); });

// salva i messaggi in un file di testo, e li rilegge
els.expMsg.addEventListener('click', async () => {
  const msgs = messageValues().filter((m) => m.trim());
  if (!msgs.length) { sysLog('warn', 'Non c\'e\' niente da esportare: scrivi almeno un messaggio.'); return; }
  const r = await window.api.esportaMessaggi(msgs);
  if (r.annullato) return;
  if (r.ok) sysLog('ok', `Esportati ${r.quanti} messaggi in ${r.percorso}`);
  else sysLog('error', 'Esportazione fallita: ' + r.error);
});
els.impMsg.addEventListener('click', async () => {
  const r = await window.api.importaMessaggi();
  if (r.annullato) return;
  if (!r.ok) { sysLog('error', 'Importazione fallita: ' + r.error); return; }
  renderMessages(r.messaggi);
  scheduleSave();
  refresh();
  sysLog('ok', `Importati ${r.messaggi.length} messaggi` + (r.quanti > 9 ? ` (nel file ce n'erano ${r.quanti}, tenuti i primi 9)` : ''));
});

// finestrella della nuova versione
let urlAggiornamento = '';
window.api.onAggiornamento(({ versione, url, note, attuale }) => {
  urlAggiornamento = url || '';
  els.updTesto.textContent = `Hai la versione ${attuale}. L'ultima disponibile è la ${versione}.`;
  if (note && note.trim()) { els.updNote.textContent = note.trim(); els.updNote.hidden = false; }
  els.updBox.hidden = false;
  sysLog('info', `Nuova versione disponibile: ${versione}`);
});
els.updDopo.addEventListener('click', () => { els.updBox.hidden = true; });

// finestrella aiuto e contatti
$('helpBtn').addEventListener('click', () => { $('helpBox').hidden = false; });
$('helpChiudi').addEventListener('click', () => { $('helpBox').hidden = true; });
$('helpVai').addEventListener('click', () => { window.api.apriLink('https://t.me/L1n34'); $('helpBox').hidden = true; });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('helpBox').hidden = true; $('updBox').hidden = true; } });
els.updVai.addEventListener('click', () => { if (urlAggiornamento) window.api.apriLink(urlAggiornamento); els.updBox.hidden = true; });

function refresh() {
  const [label, cls] = STATE_LABEL[state] || STATE_LABEL.idle;
  els.statePill.textContent = label;
  els.statePill.className = 'pill ' + cls;

  const active = state === 'running' || state === 'paused' || state === 'reading';
  const hasMsg = messageValues().some((m) => m.trim());
  const urlOk = /^https:\/\/docs\.google\.com\/spreadsheets\//.test(els.sheetUrl.value.trim());
  const allReady = status.browser && status.wa && status.sheet;

  setChip(els.chipBrowser, status.browser);
  setChip(els.chipWa, status.wa);
  setChip(els.chipSheet, status.sheet);

  els.sheetUrl.disabled = active || browserOpening;
  els.browserSel.disabled = active || browserOpening;
  els.pickBtn.disabled = active || browserOpening;
  els.openBtn.disabled = active || browserOpening || !urlOk;
  els.openBtn.textContent = browserOpening ? 'Apertura…' : (status.browser ? 'Riapri / ricollega browser' : 'Apri browser');

  els.startBtn.disabled = active || !allReady || !hasMsg;
  els.testBtn.disabled = active || !allReady || !hasMsg;
  els.pauseBtn.disabled = !(state === 'running' || state === 'paused');
  els.pauseBtn.textContent = state === 'paused' ? 'Riprendi' : 'Pausa';
  els.stopBtn.disabled = !(state === 'running' || state === 'paused');
  els.msgList.querySelectorAll('textarea, .rm').forEach((e) => { e.disabled = active; });
  els.addMsg.disabled = active;
  els.expMsg.disabled = active;
  els.impMsg.disabled = active;
  els.pausaSlider.disabled = active;
  els.scritturaSel.disabled = active;
}

// ---------- azioni ----------
els.openBtn.addEventListener('click', async () => {
  browserOpening = true; refresh();
  sysLog('info', 'Apro il browser…');
  const r = await window.api.openBrowser({ sheetUrl: els.sheetUrl.value.trim(), browserPath: currentBrowserPath() });
  browserOpening = false;
  if (!r.ok) sysLog('error', r.error);
  else sysLog('ok', 'Browser pronto: accedi a Google e WhatsApp Web, poi seleziona i numeri nel foglio.');
  refresh();
});

async function start(test) {
  const r = await window.api.start({ messages: messageValues(), pausa: Number(els.pausaSlider.value), scrittura: els.scritturaSel.value, test });
  if (!r.ok) sysLog('error', r.error);
}
els.startBtn.addEventListener('click', () => start(false));
els.testBtn.addEventListener('click', () => start(true));
els.pauseBtn.addEventListener('click', () => (state === 'paused' ? window.api.resume() : window.api.pause()));
els.stopBtn.addEventListener('click', () => window.api.stop());

window.api.onLog(addLog);
window.api.onStats((s) => { stats = s; renderStats(); });
window.api.onState((s) => { state = s; refresh(); });
window.api.onStatus((s) => { status = s; refresh(); });

// ---------- avvio ----------
(async () => {
  const init = await window.api.init();
  browsers = init.browsers;
  els.sheetUrl.value = init.settings.sheetUrl;
  els.pausaSlider.value = init.settings.pausa || 25;
  renderPausa();
  els.scritturaSel.value = init.settings.scrittura || 'umano';
  renderScrittura();
  fillBrowsers(init.settings.browserPath);
  renderMessages(init.settings.messages);
  renderStats();
  refresh();
  sysLog('info', 'Pronto. Dati salvati in: ' + init.dataDir);
})();
