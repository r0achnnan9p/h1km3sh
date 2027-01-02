import fs from 'node:fs';
import path from 'node:path';
import { ffmpegPath } from './ffmpeg-paths.js';

const invalid = () => new Error('录像视频参数损坏，无法安全复制。');

// Only operate on our own non-fragmented FFmpeg pieces: video mapped first,
// mdat before a terminal moov. Reject other layouts rather than moving samples.
async function readMoov(file) {
  const { size } = await file.stat();
  const header = Buffer.alloc(16);
  let media = false;
  for (let pos = 0; pos + 16 <= size;) {
    if ((await file.read(header, 0, 16, pos)).bytesRead !== 16) throw invalid();
    const type = header.toString('ascii', 4, 8);
    const short = header.readUInt32BE();
    const length = short === 1 ? Number(header.readBigUInt64BE(8)) : short;
    if (length < 8 || length > size - pos) throw invalid();
    if (type === 'mdat') media = true;
    if (type === 'moov') {
      if (!media || short === 1 || pos + length !== size || length > 32 * 1024 * 1024) throw invalid();
      const data = Buffer.alloc(length);
      if ((await file.read(data, 0, length, pos)).bytesRead !== length) throw invalid();
      return { data, pos };
    }
    pos += length;
  }
  throw invalid();
}

function avcBox(data) {
  let start = 0, end = data.length;
  const parents = [];
  // Skip the FullBox fields and entry count in stsd, and VisualSampleEntry in avc1.
  for (const type of ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd', 'avc1', 'avcC']) {
    for (;;) {
      if (start + 8 > end) throw invalid();
      const size = data.readUInt32BE(start);
      if (size < 8 || start + size > end) throw invalid();
      if (data.toString('ascii', start + 4, start + 8) === type) {
        end = start + size;
        if (type === 'avcC') return { start, end, parents };
        parents.push(start);
        start += 8 + (type === 'stsd' ? 8 : type === 'avc1' ? 78 : 0);
        break;
      }
      start += size;
    }
  }
}

async function replaceConfig(piece, sample) {
  const source = await fs.promises.open(sample, 'r');
  let config;
  try {
    const { data } = await readMoov(source);
    const { start, end } = avcBox(data);
    config = data.subarray(start, end);
  } finally { await source.close(); }

  const file = await fs.promises.open(piece, 'r+');
  try {
    const { data, pos } = await readMoov(file);
    const { start, end, parents } = avcBox(data);
    // The replacement must describe the same NAL length prefix width.
    if (config.length < 15 || end - start < 15 || (config[12] & 3) !== (data[start + 12] & 3)) throw invalid();
    const delta = config.length - (end - start);
    for (const offset of parents) data.writeUInt32BE(data.readUInt32BE(offset) + delta, offset);
    const updated = Buffer.concat([data.subarray(0, start), config, data.subarray(end)]);
    if ((await file.write(updated, 0, updated.length, pos)).bytesWritten !== updated.length) throw invalid();
    await file.truncate(pos + updated.length);
  } finally { await file.close(); }
}

export async function checkCopy(run, file, signal, diagnostics = '') {
  const options = { signal, timeoutMs: 60_000 };
  if (/sps_id\s+\d+\s+out of range/i.test(diagnostics)) {
    // Rebuild avcC from in-band SPS/PPS. Only one video packet uses raw Annex B,
    // never the actual timeline (AAC priming, B-frame DTS, gaps and GOP edges).
    const raw = path.join(path.dirname(file), 'config.h264');
    const sample = path.join(path.dirname(file), 'config.mp4');
    await run(ffmpegPath, ['-v', 'error', '-y', '-i', file, '-map', '0:v:0', '-frames:v', '1',
      '-c:v', 'copy', '-bsf:v', 'h264_mp4toannexb', '-f', 'h264', raw], options);
    await run(ffmpegPath, ['-v', 'error', '-y', '-f', 'h264', '-i', raw,
      '-map', '0:v:0', '-c:v', 'copy', sample], options);
    await replaceConfig(file, sample);
  }
  // FFmpeg can exit zero with a broken header or without producing a frame.
  const { stderr } = await run(ffmpegPath, ['-v', 'error', '-xerror', '-abort_on', 'empty_output',
    '-threads', '2', '-i', file, '-map', '0:v:0', '-frames:v', '12', '-f', 'null', '-'], options);
  if (stderr.trim()) throw invalid();
}
