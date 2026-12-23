/** Normalise les sorties binaires hétérogènes (SheetJS, docx, pptx…) en Buffer. */
export function toBuffer(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) return Buffer.from(new Uint8Array(value));
  if (value && typeof value === "object" && "buffer" in value) {
    const v = value as { buffer: ArrayBufferLike; byteOffset?: number; byteLength?: number };
    return Buffer.from(v.buffer, v.byteOffset ?? 0, v.byteLength ?? v.buffer.byteLength);
  }
  throw new Error("Sortie binaire inattendue.");
}
