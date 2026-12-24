/** How large a picture is, read from how its file begins, for the four kinds an agent can look at. */

/** The two sides of a picture in pixels. */
export type Pixels = { width: number; height: number };

/** The size of the picture in `bytes`, or null when the file does not say it where its kind should. */
export function pixelsOf(type: string, bytes: Buffer): Pixels | null {
  try {
    const { width, height } = READ[type]?.(bytes) ?? { width: 0, height: 0 };
    return width > 0 && height > 0 ? { width, height } : null;
  } catch {
    // It ends before it says how large it is.
    return null;
  }
}

const READ: Record<string, (bytes: Buffer) => Pixels | null> = {
  "image/png": (bytes) => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }),
  "image/gif": (bytes) => ({ width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) }),
  "image/jpeg": jpeg,
  "image/webp": webp,
};

// A JPEG is a chain of segments. The one that begins the picture itself names its size.
function jpeg(bytes: Buffer): Pixels | null {
  let at = 2;
  while (bytes[at] === 0xff) {
    const mark = bytes[at + 1]!;
    // C4, C8 and CC are tables, and not the start of a picture.
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) {
      return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
    }
    // A mark can be led by more than one FF.
    at += mark === 0xff ? 1 : 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

// A WebP is one of three: lossy, lossless, or either of them with more beside it.
function webp(bytes: Buffer): Pixels | null {
  const form = bytes.subarray(12, 16).toString("latin1");
  if (form === "VP8X") return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  if (form === "VP8 ") {
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  if (form !== "VP8L") return null;
  const packed = bytes.readUInt32LE(21);
  return { width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1 };
}
