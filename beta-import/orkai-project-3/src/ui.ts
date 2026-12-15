/* Minimale UI für den Browser
 *  Erstellt DOM-Elemente, bindet UnlockController und Log.
 *  Wird von main.ts aufgerufen.
 */

import { UnlockController, FirmwareFile, UnlockState } from './unlock';
import { Log } from './log';
import { SPOOF_TABLE, checkSpoof } from './spoof';

export function buildUI(log: Log): { ctrl: UnlockController } {
  const root = document.getElementById('app');
  if (!root) throw new Error('#app nicht gefunden');

  // --- Spoof-Tabelle anzeigen ---
  const tableDiv = el('div', 'spoof-table');
  tableDiv.innerHTML = '<h3>Bekannte Spoof-Einträge</h3>';
  const tbl = el('table');
  tbl.innerHTML = `<tr><th>Reported</th><th>Real</th><th>Accept</th></tr>` +
    SPOOF_TABLE.map(e => `<tr><td>${e.reported}</td><td>${e.real}</td><td>${e.accept}</td></tr>`).join('');
  tableDiv.appendChild(tbl);
  root.appendChild(tableDiv);

  // --- FW-Datei-Auswahl ---
  const fileSection = el('div', 'file-section');
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.bin,.hex,.fw';
  const fileLabel = el('span', 'file-label', 'Keine Datei gewählt');
  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files.length > 0) {
      const f = fileInput.files[0];
      fileLabel.textContent = f.name;
      log.info(`Datei gewählt: ${f.name} (${f.size} Bytes)`);
      //假的版本号 aus dem Dateinamen extrahieren, z\.B. "ninebot-max-g3-1.6.7.fw"
      const match = f.name.match(/(\d+\.\d+\.\d+)/);
      const version = match ? match[1] : '0.0.0';
      fileLabel.textContent = `${f.name} → v${version}`;
      const fw: FirmwareFile = { name: f.name, version, size: f.size };
      ctrl.setTarget(fw);
      log.ok(`Ziel-FW gesetzt: ${version}`);
    }
  });
  fileSection.appendChild(fileInput);
  fileSection.appendChild(fileLabel);
  root.appendChild(fileSection);

  // --- Start-Button ---
  const btn = el('button', 'start-btn', 'Unlock starten');
  root.appendChild(btn);

  // --- Statusanzeige ---
  const statusDiv = el('div', 'status');
  root.appendChild(statusDiv);

  // --- Fortschrittsbalken ---
  const progressOuter = el('div', 'progress-outer');
  const progressInner = el('div', 'progress-inner');
  progressOuter.appendChild(progressInner);
  root.appendChild(progressOuter);

  // --- Log-Konsole ---
  const logDiv = el('div', 'log-console');
  root.appendChild(logDiv);

  // --- Controller ---
  const ctrl = new UnlockController('1.5.0');

  btn.addEventListener('click', () => {
    btn.setAttribute('disabled', '');
    ctrl.run().finally(() => btn.removeAttribute('disabled'));
  });

  ctrl.onChange((s: UnlockState) => {
    statusDiv.textContent = `[${s.phase}] ${s.message}`;
    statusDiv.title = s.detail;
    if (s.phase === 'flashing' || s.phase === 'downgrading') {
      const pct = parseInt(s.detail) || 0;
      progressInner.style.width = `${pct}%`;
      progressInner.textContent = `${pct}%`;
    } else if (s.phase === 'done') {
      progressInner.style.width = '100%';
      progressInner.textContent = '100%';
    } else if (s.phase === 'idle') {
      progressInner.style.width = '0%';
      progressInner.textContent = '';
    }
  });

  log.onChange(entries => {
    logDiv.innerHTML = entries.map(e =>
      `<div class="log-${e.level}"><span class="log-time">${e.time}</span> ${esc(e.msg)}</div>`
    ).join('');
    logDiv.scrollTop = logDiv.scrollHeight;
  });

  return { ctrl };
}

function el(tag: string, className?: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}