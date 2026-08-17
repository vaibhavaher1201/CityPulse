/**
 * 64-bit DCT perceptual hash.
 *
 * Two photos of the same pothole taken from slightly different angles produce
 * hashes within a Hamming distance of roughly 0-12; unrelated photos sit near 32
 * (random). This is the image-similarity signal in the dedupe scorer.
 *
 * Stored in Postgres as a signed `bigint`, so comparison is `bit_count(a # b)`.
 */
import sharp from "sharp";

const SIZE = 32; // DCT input resolution
const HASH_SIDE = 8; // top-left 8x8 low-frequency block -> 64 bits

/** Precomputed DCT-II basis: cos(pi/N * (n + 0.5) * k) */
const BASIS: number[][] = (() => {
  const table: number[][] = [];
  for (let k = 0; k < SIZE; k++) {
    const row: number[] = [];
    for (let n = 0; n < SIZE; n++) {
      row.push(Math.cos((Math.PI / SIZE) * (n + 0.5) * k));
    }
    table.push(row);
  }
  return table;
})();

function dct2d(input: number[][]): number[][] {
  // Rows first.
  const rows: number[][] = [];
  for (let y = 0; y < SIZE; y++) {
    const out = new Array<number>(SIZE).fill(0);
    for (let k = 0; k < SIZE; k++) {
      let sum = 0;
      for (let n = 0; n < SIZE; n++) sum += input[y][n] * BASIS[k][n];
      out[k] = sum;
    }
    rows.push(out);
  }
  // Then columns.
  const result: number[][] = Array.from({ length: SIZE }, () => new Array<number>(SIZE).fill(0));
  for (let x = 0; x < SIZE; x++) {
    for (let k = 0; k < SIZE; k++) {
      let sum = 0;
      for (let n = 0; n < SIZE; n++) sum += rows[n][x] * BASIS[k][n];
      result[k][x] = sum;
    }
  }
  return result;
}

export async function computePhash(image: Buffer): Promise<bigint> {
  const raw = await sharp(image)
    .greyscale()
    .resize(SIZE, SIZE, { fit: "fill" })
    .raw()
    .toBuffer();

  const pixels: number[][] = [];
  for (let y = 0; y < SIZE; y++) {
    const row: number[] = [];
    for (let x = 0; x < SIZE; x++) row.push(raw[y * SIZE + x]);
    pixels.push(row);
  }

  const freq = dct2d(pixels);

  // Low-frequency block, skipping the DC term (overall brightness) when
  // computing the median so exposure differences don't flip every bit.
  const block: number[] = [];
  for (let y = 0; y < HASH_SIDE; y++) {
    for (let x = 0; x < HASH_SIDE; x++) block.push(freq[y][x]);
  }

  const forMedian = block.slice(1).sort((a, b) => a - b);
  const median = (forMedian[30] + forMedian[31]) / 2;

  let bits = 0n;
  for (let i = 0; i < 64; i++) {
    bits = (bits << 1n) | (block[i] > median ? 1n : 0n);
  }

  // Postgres bigint is signed; wrap the unsigned 64-bit value into that range.
  return BigInt.asIntN(64, bits);
}

/** Number of differing bits between two hashes. 0 = identical, 32 = unrelated. */
export function hammingDistance(a: bigint, b: bigint): number {
  let x = BigInt.asUintN(64, a) ^ BigInt.asUintN(64, b);
  let count = 0;
  while (x) {
    x &= x - 1n;
    count++;
  }
  return count;
}
