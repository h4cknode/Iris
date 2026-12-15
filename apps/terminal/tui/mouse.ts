import { Readable } from "node:stream";
import type { ReadStream } from "node:tty";

export const scrollHistory = Symbol("scroll history");

/** Keep forwarded or late mouse reports out of the keyboard stream, in input order. */
export function mouseInput(source: NodeJS.ReadableStream): NodeJS.ReadableStream {
  return "isTTY" in source && source.isTTY && "setRawMode" in source
    ? new MouseInput(source as ReadStream) : source;
}

class MouseInput extends Readable {
  readonly isTTY = true;
  private pending = "";
  private pasting = false;
  private escapeTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly tty: ReadStream) {
    super({ objectMode: true, read() {} });
  }

  // The source decodes UTF-8 across reads. Our queue holds whole key strings or wheel deltas.
  override setEncoding(encoding: BufferEncoding): this { this.tty.setEncoding(encoding); return this; }
  ref() { this.tty.ref?.(); }
  unref() { this.tty.unref?.(); }
  setRawMode(enabled: boolean) {
    this.tty.setRawMode(enabled);
    if (enabled) {
      this.tty.on("readable", this.receive);
    } else {
      this.tty.off("readable", this.receive);
      clearTimeout(this.escapeTimer);
      this.pending = "";
      this.pasting = false;
    }
  }

  override read(size?: number): ReturnType<Readable["read"]> {
    let item: string | number | null = super.read(size);
    let steps = 0;
    while (typeof item === "number") {
      // Scroll a burst once, but keep reversals and intervening keys in order.
      if (steps * item < 0) { this.emit(scrollHistory, steps); steps = 0; }
      steps += item;
      item = super.read(size);
    }
    if (steps) this.emit(scrollHistory, steps);
    return item;
  }

  private receive = () => {
    let chunk: string | null;
    while ((chunk = this.tty.read()) !== null) this.split(chunk);
  };

  private split(chunk: string) {
    clearTimeout(this.escapeTimer);
    const input = this.pending + chunk;
    // Keep a possible mouse report or bracketed-paste delimiter across terminal reads.
    const tail = /\x1b(?:\[(?:<[\d;]*|2(?:0[01]?)?)?)?$/.exec(input);
    this.pending = tail && tail[0].length <= 48 ? tail[0] : "";
    const ready = input.slice(0, input.length - this.pending.length);
    let start = 0;
    for (const m of ready.matchAll(/\x1b\[(?:20([01])~|<(\d+);\d+;\d+([Mm])|<[\d;]*)/g)) {
      if (m[1] !== undefined) {
        this.pasting = m[1] === "0";
      } else if (!this.pasting) {
        if (m.index > start) this.push(ready.slice(start, m.index));
        const button = Number(m[2]) & ~28; // Ignore Shift, Alt and Ctrl on wheel reports.
        if (m[3] === "M" && (button === 64 || button === 65)) this.push(button === 64 ? 3 : -3);
        start = m.index + m[0].length;
      }
    }
    if (start < ready.length) this.push(ready.slice(start));
    // A standalone Esc is also a key. Once CSI has begun, wait for its remaining bytes.
    if (this.pending === "\x1b" && !this.pasting) {
      this.escapeTimer = setTimeout(() => { this.push(this.pending); this.pending = ""; }, 25);
    }
  }
}
