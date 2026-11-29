// SPDX-License-Identifier: MIT
//
// Little-endian growable byte writer for the USDC crate encoder. Every field
// in the crate binary format is little-endian; every quantity we emit (section
// offsets, sizes, counts) fits exactly in a JS number, so 64-bit values are
// written through BigInt without loss.

/** Append-only little-endian byte writer backed by a growable Uint8Array. */
export class ByteWriter {
  private buffer: Uint8Array
  private view: DataView
  private offset = 0

  constructor(initialCapacity = 256) {
    const size = Math.max(8, Math.trunc(initialCapacity))
    this.buffer = new Uint8Array(size)
    this.view = new DataView(this.buffer.buffer)
  }

  /** Number of bytes written so far. */
  get length(): number {
    return this.offset
  }

  private ensure(extra: number): void {
    const needed = this.offset + extra
    if (needed <= this.buffer.length) return
    let size = this.buffer.length * 2
    while (size < needed) size *= 2
    const next = new Uint8Array(size)
    next.set(this.buffer.subarray(0, this.offset))
    this.buffer = next
    this.view = new DataView(next.buffer)
  }

  u8(value: number): void {
    this.ensure(1)
    this.view.setUint8(this.offset, value & 0xff)
    this.offset += 1
  }

  u32(value: number): void {
    this.ensure(4)
    this.view.setUint32(this.offset, value >>> 0, true)
    this.offset += 4
  }

  i32(value: number): void {
    this.ensure(4)
    this.view.setInt32(this.offset, value | 0, true)
    this.offset += 4
  }

  /** Writes an unsigned 64-bit value; `value` must be a non-negative integer. */
  u64(value: number): void {
    this.ensure(8)
    this.view.setBigUint64(this.offset, BigInt(Math.trunc(value)), true)
    this.offset += 8
  }

  f64(value: number): void {
    this.ensure(8)
    this.view.setFloat64(this.offset, value, true)
    this.offset += 8
  }

  bytes(source: Uint8Array): void {
    this.ensure(source.length)
    this.buffer.set(source, this.offset)
    this.offset += source.length
  }

  fill(count: number, value: number): void {
    this.ensure(count)
    this.buffer.fill(value & 0xff, this.offset, this.offset + count)
    this.offset += count
  }

  /** Pads with zero bytes up to the next multiple of `boundary`; returns the new offset. */
  align(boundary: number): number {
    const pad = (boundary - (this.offset % boundary)) % boundary
    if (pad > 0) this.fill(pad, 0)
    return this.offset
  }

  /** Copy of the written bytes (exact length, not the spare capacity). */
  toUint8Array(): Uint8Array {
    return this.buffer.slice(0, this.offset)
  }
}
