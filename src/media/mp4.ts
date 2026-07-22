import {readFile} from "node:fs/promises";

export type IsoBox = {type: string; offset: number; size: number};

export const parseTopLevelBoxes = (data: Buffer): IsoBox[] => {
  const boxes: IsoBox[] = [];
  let offset = 0;
  while (offset + 8 <= data.length) {
    const size32 = data.readUInt32BE(offset);
    const type = data.toString("ascii", offset + 4, offset + 8);
    let headerSize = 8;
    let size: number;
    if (size32 === 1) {
      if (offset + 16 > data.length) throw new Error(`Truncated extended ${type} box`);
      const size64 = data.readBigUInt64BE(offset + 8);
      if (size64 > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error(`${type} box is too large to inspect safely`);
      }
      size = Number(size64);
      headerSize = 16;
    } else if (size32 === 0) {
      size = data.length - offset;
    } else {
      size = size32;
    }

    if (size < headerSize || offset + size > data.length) {
      throw new Error(`Invalid ${type} box at byte ${offset}`);
    }
    boxes.push({type, offset, size});
    offset += size;
  }
  if (offset !== data.length) throw new Error(`Trailing ${data.length - offset} bytes after MP4 boxes`);
  return boxes;
};

export const assertMoovBeforeMdat = async (path: string): Promise<IsoBox[]> => {
  const boxes = parseTopLevelBoxes(await readFile(path));
  const moov = boxes.find((box) => box.type === "moov");
  const mdat = boxes.find((box) => box.type === "mdat");
  if (!moov || !mdat) throw new Error(`${path} must contain both moov and mdat boxes.`);
  if (moov.offset >= mdat.offset) throw new Error(`${path} is not faststart: moov follows mdat.`);
  return boxes;
};
