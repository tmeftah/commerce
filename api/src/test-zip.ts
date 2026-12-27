import { crc32, inflateRawSync } from "node:zlib";

/** Files of a zip, read from its directory as Excel does. */
export function readZip(data: Buffer): Map<string, string> {
  const end = data.length - 22;
  if (data.readUInt32LE(end) !== 0x06054b50) throw new Error("not a zip");
  const files = new Map<string, string>();
  let at = data.readUInt32LE(end + 16);
  for (let i = 0; i < data.readUInt16LE(end + 10); i++) {
    if (data.readUInt32LE(at) !== 0x02014b50) throw new Error("bad directory");
    const [crc, packed, size, nameLength] = [data.readUInt32LE(at + 16), data.readUInt32LE(at + 20), data.readUInt32LE(at + 24), data.readUInt16LE(at + 28)];
    const local = data.readUInt32LE(at + 42);
    const start = local + 30 + data.readUInt16LE(local + 26);
    const content = inflateRawSync(data.subarray(start, start + packed));
    if (content.length !== size || crc32(content) !== crc) throw new Error("damaged file");
    files.set(data.toString("utf8", at + 46, at + 46 + nameLength), content.toString("utf8"));
    at += 46 + nameLength;
  }
  return files;
}
