interface ProgressOutput {
  write(text: string): unknown;
  isTTY?: boolean;
}

export class ProgressBar {
  private timer?: ReturnType<typeof setInterval>;
  private label = '';
  private completed = 0;
  private total = 0;
  private frame = 0;

  constructor(private output: ProgressOutput = process.stderr) {}

  update(label: string, completed: number, total: number): void {
    const changed = label !== this.label || total !== this.total ||
      Math.floor(20 * completed / (total || 1)) !== Math.floor(20 * this.completed / (this.total || 1));
    this.label = label;
    this.completed = completed;
    this.total = total;
    if (this.output.isTTY && !this.timer) this.timer = setInterval(() => this.render(), 120);
    if (this.output.isTTY || changed || completed === total) this.render();
  }

  private render(): void {
    const fraction = this.total ? Math.min(1, this.completed / this.total) : 1;
    const filled = Math.round(fraction * 20);
    const bar = `[${'#'.repeat(filled)}${'-'.repeat(20 - filled)}]`;
    const spinner = '|/-\\'[this.frame++ % 4];
    const line = `${spinner} ${bar} ${this.completed}/${this.total} ${this.label}`;
    this.output.write(this.output.isTTY ? `\r\x1b[2K${line}` : `${line}\n`);
  }

  finish(message: string): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.output.write(this.output.isTTY ? `\r\x1b[2K${message}\n` : `${message}\n`);
  }

  log(message: string): void {
    this.output.write(`${this.output.isTTY ? '\r\x1b[2K' : ''}${message}\n`);
    if (this.output.isTTY && this.timer) this.render();
  }
}
