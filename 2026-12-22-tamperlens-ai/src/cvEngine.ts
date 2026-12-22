export interface TamperRegion {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  areaPct: number;
  peakScore: number;
  severity: "HIGH" | "MEDIUM";
}

export interface StageTimings {
  normalizeMs: number;
  alignMs: number;
  ssimEdgeMs: number;
  clusterMs: number;
  totalMs: number;
}

export interface InspectionResult {
  width: number;
  height: number;
  tileW: number;
  tileH: number;
  tileSize: number;
  verdict: "CLEAN PASS" | "TAMPER DETECTED";
  dx: number;
  dy: number;
  gainApplied: number;
  offsetApplied: number;
  naiveDiffPct: number;
  tamperAreaPct: number;
  falseAlarmReductionPct: number;
  regions: TamperRegion[];
  heatmap: Float32Array; // length tileW * tileH, values 0..1
  naiveMask: Uint8Array; // length width * height, 0 or 1
  alignedRgba: Uint8ClampedArray;
  timings: StageTimings;
}

export const ANALYSIS_W = 384;
export const ANALYSIS_H = 216;
const TILE_SIZE = 4;
const ALIGN_MARGIN = 14;
const MAX_SHIFT = 10;

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

export function inspectFrames(
  refRgba: Uint8ClampedArray,
  testRgba: Uint8ClampedArray,
  width = ANALYSIS_W,
  height = ANALYSIS_H,
  options?: { ssimThreshold?: number; naiveThreshold?: number }
): InspectionResult {
  const ssimThreshold = options?.ssimThreshold ?? 0.24;
  const naiveThreshold = options?.naiveThreshold ?? 24;
  const n = width * height;
  const t0 = nowMs();

  // Stage 1: Illumination Normalization + Naive |A - B| baseline
  const refLuma = new Float32Array(n);
  const testLuma = new Float32Array(n);
  const naiveMask = new Uint8Array(n);

  let sumR = 0;
  let sumT = 0;
  let naiveCount = 0;

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const rl = 0.299 * refRgba[p] + 0.587 * refRgba[p + 1] + 0.114 * refRgba[p + 2];
    const tl = 0.299 * testRgba[p] + 0.587 * testRgba[p + 1] + 0.114 * testRgba[p + 2];
    refLuma[i] = rl;
    testLuma[i] = tl;
    sumR += rl;
    sumT += tl;
    if (Math.abs(rl - tl) > naiveThreshold) {
      naiveMask[i] = 1;
      naiveCount++;
    }
  }

  const muR = sumR / n;
  const muT = sumT / n;
  let varR = 0;
  let varT = 0;
  for (let i = 0; i < n; i++) {
    const dr = refLuma[i] - muR;
    const dt = testLuma[i] - muT;
    varR += dr * dr;
    varT += dt * dt;
  }
  const sdR = Math.sqrt(varR / n);
  const sdT = Math.sqrt(varT / n);
  const gain = Math.max(0.55, Math.min(1.85, sdR / Math.max(sdT, 1.0)));
  const offset = muR - gain * muT;

  const testNorm = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = gain * testLuma[i] + offset;
    testNorm[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  const t1 = nowMs();

  // Stage 2: Coarse-to-Fine Translation Alignment (2x downsampled coarse -> full-res refine)
  const dw = width >> 1;
  const dh = height >> 1;
  const refDs = new Float32Array(dw * dh);
  const testDs = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const sy = y << 1;
    const row0 = sy * width;
    const row1 = (sy + 1) * width;
    const drow = y * dw;
    for (let x = 0; x < dw; x++) {
      const sx = x << 1;
      refDs[drow + x] =
        0.25 * (refLuma[row0 + sx] + refLuma[row0 + sx + 1] + refLuma[row1 + sx] + refLuma[row1 + sx + 1]);
      testDs[drow + x] =
        0.25 * (testNorm[row0 + sx] + testNorm[row0 + sx + 1] + testNorm[row1 + sx] + testNorm[row1 + sx + 1]);
    }
  }

  const maxDs = MAX_SHIFT >> 1;
  const marginDs = ALIGN_MARGIN >> 1;
  let bestDsDx = 0;
  let bestDsDy = 0;
  let bestDsErr = Infinity;

  for (let dy = -maxDs; dy <= maxDs; dy++) {
    for (let dx = -maxDs; dx <= maxDs; dx++) {
      let err = 0;
      for (let y = marginDs; y < dh - marginDs; y += 2) {
        const rRow = y * dw;
        const tRow = (y + dy) * dw;
        for (let x = marginDs; x < dw - marginDs; x += 2) {
          const d = refDs[rRow + x] - testDs[tRow + x + dx];
          err += d < 0 ? -d : d;
        }
      }
      if (err < bestDsErr) {
        bestDsErr = err;
        bestDsDx = dx;
        bestDsDy = dy;
      }
    }
  }

  // Full-resolution refinement around (2*bestDsDx, 2*bestDsDy)
  let bestDx = bestDsDx << 1;
  let bestDy = bestDsDy << 1;
  let bestErr = Infinity;
  const cDx = bestDx;
  const cDy = bestDy;

  for (let dy = cDy - 1; dy <= cDy + 1; dy++) {
    if (dy < -MAX_SHIFT || dy > MAX_SHIFT) continue;
    for (let dx = cDx - 1; dx <= cDx + 1; dx++) {
      if (dx < -MAX_SHIFT || dx > MAX_SHIFT) continue;
      let err = 0;
      for (let y = ALIGN_MARGIN; y < height - ALIGN_MARGIN; y += 2) {
        const rRow = y * width;
        const tRow = (y + dy) * width;
        for (let x = ALIGN_MARGIN; x < width - ALIGN_MARGIN; x += 2) {
          const d = refLuma[rRow + x] - testNorm[tRow + x + dx];
          err += d < 0 ? -d : d;
        }
      }
      if (err < bestErr) {
        bestErr = err;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  // Warp testNorm and testRgba by (bestDx, bestDy)
  const alignedLuma = new Float32Array(n);
  const alignedRgba = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.max(0, Math.min(height - 1, y + bestDy));
    const dstRow = y * width;
    const srcRow = sy * width;
    for (let x = 0; x < width; x++) {
      const sx = Math.max(0, Math.min(width - 1, x + bestDx));
      const di = dstRow + x;
      const si = srcRow + sx;
      alignedLuma[di] = testNorm[si];
      const dp = di << 2;
      const sp = si << 2;
      alignedRgba[dp] = testRgba[sp];
      alignedRgba[dp + 1] = testRgba[sp + 1];
      alignedRgba[dp + 2] = testRgba[sp + 2];
      alignedRgba[dp + 3] = 255;
    }
  }
  const t2 = nowMs();

  // Stage 3: Windowed SSIM + Sobel Gradient Edge Difference
  const tileW = Math.floor(width / TILE_SIZE);
  const tileH = Math.floor(height / TILE_SIZE);
  const heatmap = new Float32Array(tileW * tileH);
  const rawMask = new Uint8Array(tileW * tileH);

  const C1 = 6.5025;
  const C2 = 58.5225;
  const tileMarginX = Math.ceil(ALIGN_MARGIN / TILE_SIZE);
  const tileMarginY = Math.ceil(ALIGN_MARGIN / TILE_SIZE);

  for (let ty = tileMarginY; ty < tileH - tileMarginY; ty++) {
    const y0 = ty * TILE_SIZE;
    for (let tx = tileMarginX; tx < tileW - tileMarginX; tx++) {
      const x0 = tx * TILE_SIZE;
      let sumA = 0;
      let sumB = 0;
      let sumEdgeA = 0;
      let sumEdgeB = 0;

      for (let py = 0; py < TILE_SIZE; py++) {
        const y = y0 + py;
        const row = y * width;
        const rowUp = (y - 1) * width;
        const rowDn = (y + 1) * width;
        for (let px = 0; px < TILE_SIZE; px++) {
          const x = x0 + px;
          const idx = row + x;
          sumA += refLuma[idx];
          sumB += alignedLuma[idx];

          // Fast Sobel gradient magnitude
          const gxA =
            -refLuma[rowUp + x - 1] + refLuma[rowUp + x + 1] -
            2 * refLuma[row + x - 1] + 2 * refLuma[row + x + 1] -
            refLuma[rowDn + x - 1] + refLuma[rowDn + x + 1];
          const gyA =
            -refLuma[rowUp + x - 1] - 2 * refLuma[rowUp + x] - refLuma[rowUp + x + 1] +
            refLuma[rowDn + x - 1] + 2 * refLuma[rowDn + x] + refLuma[rowDn + x + 1];
          sumEdgeA += Math.abs(gxA) + Math.abs(gyA);

          const gxB =
            -alignedLuma[rowUp + x - 1] + alignedLuma[rowUp + x + 1] -
            2 * alignedLuma[row + x - 1] + 2 * alignedLuma[row + x + 1] -
            alignedLuma[rowDn + x - 1] + alignedLuma[rowDn + x + 1];
          const gyB =
            -alignedLuma[rowUp + x - 1] - 2 * alignedLuma[rowUp + x] - alignedLuma[rowUp + x + 1] +
            alignedLuma[rowDn + x - 1] + 2 * alignedLuma[rowDn + x] + alignedLuma[rowDn + x + 1];
          sumEdgeB += Math.abs(gxB) + Math.abs(gyB);
        }
      }

      const inv = 1 / (TILE_SIZE * TILE_SIZE);
      const meanA = sumA * inv;
      const meanB = sumB * inv;
      let vA = 0;
      let vB = 0;
      let cov = 0;

      for (let py = 0; py < TILE_SIZE; py++) {
        const row = (y0 + py) * width;
        for (let px = 0; px < TILE_SIZE; px++) {
          const idx = row + x0 + px;
          const da = refLuma[idx] - meanA;
          const db = alignedLuma[idx] - meanB;
          vA += da * da;
          vB += db * db;
          cov += da * db;
        }
      }

      vA *= inv;
      vB *= inv;
      cov *= inv;

      const ssim =
        ((2 * meanA * meanB + C1) * (2 * cov + C2)) /
        ((meanA * meanA + meanB * meanB + C1) * (vA + vB + C2));
      const dssim = Math.max(0, Math.min(1, (1 - ssim) * 0.5));
      const edgeDelta = Math.min(1, Math.abs(sumEdgeA - sumEdgeB) * inv / 320);
      const score = Math.min(1, dssim * 1.45 + edgeDelta * 0.75);

      const ti = ty * tileW + tx;
      heatmap[ti] = score;
      if (score >= ssimThreshold) rawMask[ti] = 1;
    }
  }

  // 3x3 morphological despeckle
  const cleanMask = new Uint8Array(tileW * tileH);
  for (let ty = tileMarginY; ty < tileH - tileMarginY; ty++) {
    for (let tx = tileMarginX; tx < tileW - tileMarginX; tx++) {
      const ti = ty * tileW + tx;
      if (!rawMask[ti]) continue;
      let neighbors = 0;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (ox === 0 && oy === 0) continue;
          if (rawMask[(ty + oy) * tileW + (tx + ox)]) neighbors++;
        }
      }
      if (neighbors >= 2) cleanMask[ti] = 1;
    }
  }
  const t3 = nowMs();

  // Stage 4: Connected-Component Blob Clustering
  const visited = new Uint8Array(tileW * tileH);
  const regions: TamperRegion[] = [];
  const queue = new Int32Array(tileW * tileH);
  let flaggedTiles = 0;
  let regionId = 1;

  for (let ty = tileMarginY; ty < tileH - tileMarginY; ty++) {
    for (let tx = tileMarginX; tx < tileW - tileMarginX; tx++) {
      const start = ty * tileW + tx;
      if (!cleanMask[start] || visited[start]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      visited[start] = 1;

      let minX = tx;
      let maxX = tx;
      let minY = ty;
      let maxY = ty;
      let count = 0;
      let peak = 0;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % tileW;
        const cy = (cur - cx) / tileW;
        count++;
        if (heatmap[cur] > peak) peak = heatmap[cur];
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (ox === 0 && oy === 0) continue;
            const nx = cx + ox;
            const ny = cy + oy;
            if (nx < tileMarginX || nx >= tileW - tileMarginX || ny < tileMarginY || ny >= tileH - tileMarginY) {
              continue;
            }
            const ni = ny * tileW + nx;
            if (cleanMask[ni] && !visited[ni]) {
              visited[ni] = 1;
              queue[tail++] = ni;
            }
          }
        }
      }

      if (count >= 3) {
        flaggedTiles += count;
        const areaPct = ((count * TILE_SIZE * TILE_SIZE) / n) * 100;
        regions.push({
          id: regionId++,
          x: Math.max(0, minX * TILE_SIZE - 2),
          y: Math.max(0, minY * TILE_SIZE - 2),
          w: (maxX - minX + 1) * TILE_SIZE + 4,
          h: (maxY - minY + 1) * TILE_SIZE + 4,
          areaPct: Number(areaPct.toFixed(2)),
          peakScore: Number(peak.toFixed(2)),
          severity: peak >= 0.55 || areaPct >= 0.8 ? "HIGH" : "MEDIUM",
        });
      }
    }
  }

  regions.sort((a, b) => b.areaPct - a.areaPct);
  const t4 = nowMs();

  const naiveDiffPct = Number(((naiveCount / n) * 100).toFixed(2));
  const tamperAreaPct = Number((((flaggedTiles * TILE_SIZE * TILE_SIZE) / n) * 100).toFixed(2));
  const falseAlarmReductionPct =
    naiveDiffPct > 0.05
      ? Number(Math.max(0, ((naiveDiffPct - tamperAreaPct) / naiveDiffPct) * 100).toFixed(1))
      : 0;

  return {
    width,
    height,
    tileW,
    tileH,
    tileSize: TILE_SIZE,
    verdict: regions.length > 0 ? "TAMPER DETECTED" : "CLEAN PASS",
    dx: bestDx,
    dy: bestDy,
    gainApplied: Number(gain.toFixed(3)),
    offsetApplied: Number(offset.toFixed(1)),
    naiveDiffPct,
    tamperAreaPct,
    falseAlarmReductionPct,
    regions,
    heatmap,
    naiveMask,
    alignedRgba,
    timings: {
      normalizeMs: Number((t1 - t0).toFixed(3)),
      alignMs: Number((t2 - t1).toFixed(3)),
      ssimEdgeMs: Number((t3 - t2).toFixed(3)),
      clusterMs: Number((t4 - t3).toFixed(3)),
      totalMs: Number((t4 - t0).toFixed(3)),
    },
  };
}
