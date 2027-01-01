/**
 * Long lists in little memory, for the songbook (D-251): tens of thousands of short texts as
 * separate strings take several times their length, and the live server has no room for that.
 */
const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();
const LINE = 10;

/** Many short texts in one piece of bytes, a line break before and behind each. */
export class Texts {
  constructor(
    private readonly bytes: Uint8Array,
    /** Where each begins; one more than there are texts. */
    private readonly starts: Uint32Array,
  ) {}

  get length(): number {
    return this.starts.length - 1;
  }

  at(i: number): string {
    return DECODER.decode(this.bytes.subarray(this.starts[i]!, this.starts[i + 1]! - 1));
  }

  /** Every place that holds `part`, in order: the text it is in, and the bytes before and behind it. Begin and end of a text are line breaks. */
  find(part: string, found: (i: number, before: number, behind: number) => void): void {
    if (!part) return;
    const { starts } = this;
    const bytes = Buffer.from(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    const wanted = Buffer.from(part);
    let text = 0;
    for (let at = bytes.indexOf(wanted); at >= 0; at = bytes.indexOf(wanted, at + 1)) {
      // A line break in front belongs to the text before; what is looked for begins behind it.
      const inside = wanted[0] === LINE ? at + 1 : at;
      if (inside >= starts[this.length]!) return;
      while (starts[text + 1]! <= inside) text += 1;
      found(text, bytes[at - 1] ?? LINE, bytes[at + wanted.length] ?? LINE);
    }
  }
}

export class TextsMaker {
  private bytes = new Uint8Array(1 << 16);
  private starts = new Uint32Array(1 << 12);
  private end = 1;
  private count = 0;

  constructor() {
    this.bytes[0] = LINE;
    this.starts[0] = 1;
  }

  add(text: string): number {
    const line = text.replace(/\n/gu, ' ');
    // At most three bytes for each unit of a string.
    if (this.end + line.length * 3 + 1 > this.bytes.length) this.bytes = grown(this.bytes, new Uint8Array(Math.max(this.bytes.length * 1.5, this.end + line.length * 3 + 1)));
    if (this.count + 2 > this.starts.length) this.starts = grown(this.starts, new Uint32Array(this.starts.length * 1.5));
    this.end += ENCODER.encodeInto(line, this.bytes.subarray(this.end)).written;
    this.bytes[this.end++] = LINE;
    this.starts[++this.count] = this.end;
    return this.count - 1;
  }

  done(): Texts {
    return new Texts(this.bytes.slice(0, this.end), this.starts.slice(0, this.count + 1));
  }
}

function grown<T extends Uint8Array | Uint32Array>(from: T, to: T): T {
  to.set(from);
  return to;
}

/** A list of numbers for each of many owners, in the order given. `each` is run twice and must tell the same. */
export class Lists {
  private readonly starts: Uint32Array;
  private readonly items: Uint32Array;

  constructor(owners: number, each: (put: (owner: number, item: number) => void) => void) {
    this.starts = new Uint32Array(owners + 1);
    each((owner) => (this.starts[owner + 1]! += 1));
    for (let i = 0; i < owners; i += 1) this.starts[i + 1]! += this.starts[i]!;
    this.items = new Uint32Array(this.starts[owners]!);
    const next = this.starts.slice();
    each((owner, item) => (this.items[next[owner]!++] = item));
  }

  of(owner: number): Uint32Array {
    return this.items.subarray(this.starts[owner]!, this.starts[owner + 1]!);
  }

  count(owner: number): number {
    return this.starts[owner + 1]! - this.starts[owner]!;
  }
}

/** A string of its own. What is cut out of a longer one, or put together of pieces, keeps all of that in memory otherwise. */
export const compact = (text: string): string => DECODER.decode(ENCODER.encode(text));
