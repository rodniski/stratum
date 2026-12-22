/**
 * Zero-dependency `.safetensors` binary parser for browser Deep Learning.
 *
 * Allows loading real PyTorch / HuggingFace `.safetensors` files directly into
 * Float32Arrays and WebGPU storage buffers with no server round-trip.
 * Spec: 8-byte u64 LE header length + UTF-8 JSON metadata + raw tensor bytes.
 */

export interface TensorMeta {
  dtype: "F32" | "F16" | "BF16" | "I32" | "U8" | string;
  shape: number[];
  data_offsets: [number, number];
}

export interface ParsedSafetensors {
  metadata: Record<string, string>;
  tensors: Map<string, { meta: TensorMeta; data: Float32Array }>;
}

function f16ToF32(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? Number.NaN : s ? -Infinity : Infinity;
  return (s ? -1 : 1) * 2 ** (e - 15) * (1 + f / 1024);
}

const bf16Buf = new ArrayBuffer(4);
const bf16U32 = new Uint32Array(bf16Buf);
const bf16F32 = new Float32Array(bf16Buf);

function bf16ToF32(b: number): number {
  bf16U32[0] = b << 16;
  return bf16F32[0] ?? 0;
}

export function parseSafetensors(buffer: ArrayBuffer): ParsedSafetensors {
  if (buffer.byteLength < 8) {
    throw new Error("[stratum:neural] Invalid safetensors: file smaller than 8 bytes");
  }
  const view = new DataView(buffer);
  const headerLenLo = view.getUint32(0, true);
  const headerLenHi = view.getUint32(4, true);
  if (headerLenHi !== 0 || 8 + headerLenLo > buffer.byteLength) {
    throw new Error("[stratum:neural] Invalid safetensors header length");
  }

  const headerBytes = new Uint8Array(buffer, 8, headerLenLo);
  const headerJson = new TextDecoder().decode(headerBytes);
  const raw = JSON.parse(headerJson) as Record<string, unknown>;

  const metadata = (raw.__metadata__ as Record<string, string> | undefined) ?? {};
  const dataStart = 8 + headerLenLo;
  const tensors = new Map<string, { meta: TensorMeta; data: Float32Array }>();

  for (const [name, entry] of Object.entries(raw)) {
    if (name === "__metadata__") continue;
    const meta = entry as TensorMeta;
    const [start, end] = meta.data_offsets;
    const byteOffset = dataStart + start;
    const byteLen = end - start;
    if (byteOffset + byteLen > buffer.byteLength) {
      throw new Error(`[stratum:neural] Tensor "${name}" overflows safetensors file`);
    }

    let data: Float32Array;
    if (meta.dtype === "F32") {
      // Copy if unaligned for Float32Array
      if (byteOffset % 4 === 0) {
        data = new Float32Array(buffer, byteOffset, byteLen / 4);
      } else {
        const copy = buffer.slice(byteOffset, byteOffset + byteLen);
        data = new Float32Array(copy);
      }
    } else if (meta.dtype === "F16") {
      const count = byteLen / 2;
      const u16 = new Uint16Array(buffer.slice(byteOffset, byteOffset + byteLen));
      data = new Float32Array(count);
      for (let i = 0; i < count; i++) data[i] = f16ToF32(u16[i] ?? 0);
    } else if (meta.dtype === "BF16") {
      const count = byteLen / 2;
      const u16 = new Uint16Array(buffer.slice(byteOffset, byteOffset + byteLen));
      data = new Float32Array(count);
      for (let i = 0; i < count; i++) data[i] = bf16ToF32(u16[i] ?? 0);
    } else {
      throw new Error(
        `[stratum:neural] Unsupported dtype "${meta.dtype}" in tensor "${name}"`,
      );
    }

    tensors.set(name, { meta, data });
  }

  return { metadata, tensors };
}

/** Encode tensors into a valid `.safetensors` binary (useful for exporting weights). */
export function encodeSafetensors(
  tensors: Record<string, { shape: number[]; data: Float32Array }>,
  metadata: Record<string, string> = { format: "stratum-mlp-v1" },
): ArrayBuffer {
  const header: Record<string, unknown> = { __metadata__: metadata };
  let offset = 0;
  const chunks: Uint8Array[] = [];

  for (const [name, { shape, data }] of Object.entries(tensors)) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    header[name] = {
      dtype: "F32",
      shape,
      data_offsets: [offset, offset + bytes.byteLength],
    };
    offset += bytes.byteLength;
    chunks.push(bytes);
  }

  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const paddedHeaderLen = Math.ceil(headerBytes.byteLength / 8) * 8;
  const out = new ArrayBuffer(8 + paddedHeaderLen + offset);
  const view = new DataView(out);
  view.setUint32(0, paddedHeaderLen, true);
  view.setUint32(4, 0, true);

  const outU8 = new Uint8Array(out);
  outU8.set(headerBytes, 8);
  // Pad header with ASCII spaces (valid JSON whitespace per safetensors spec)
  for (let i = headerBytes.byteLength; i < paddedHeaderLen; i++) {
    outU8[8 + i] = 0x20;
  }

  let writeAt = 8 + paddedHeaderLen;
  for (const chunk of chunks) {
    outU8.set(chunk, writeAt);
    writeAt += chunk.byteLength;
  }
  return out;
}
