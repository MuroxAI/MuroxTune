/* Log-Konsole
 *  Sammelt Nachrichten und gibt sie als Array zurück.
 *  In der UI wird das in ein <div> gerendert.
 */

export interface LogEntry {
  time: string;
  level: 'info' | 'warn' | 'error' | 'ok';
  msg: string;
}

export class Log {
  private entries: LogEntry[] = [];
  private listeners: ((entries: LogEntry[]) => void)[] = [];

  private stamp(): string {
    const d = new Date();
    return [d.getHours(), d.getMinutes(), d.getSeconds()].map(v => String(v).padStart(2, '0')).join(':');
  }

  push(level: LogEntry['level'], msg: string): void {
    this.entries.push({ time: this.stamp(), level, msg });
    this.listeners.forEach(fn => fn([...this.entries]));
  }

  info(msg: string)  { this.push('info', msg); }
  warn(msg: string)  { this.push('warn', msg); }
  error(msg: string) { this.push('error', msg); }
  ok(msg: string)    { this.push('ok', msg); }

  getEntries(): LogEntry[] { return [...this.entries]; }
  onChange(fn: (entries: LogEntry[]) => void): void { this.listeners.push(fn); }
}