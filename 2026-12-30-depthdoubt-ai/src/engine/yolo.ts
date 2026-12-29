import * as ort from "onnxruntime-web";
import { YOLO_VEHICLE, type Detection } from "./types";

export interface YoloSession {
  session: ort.InferenceSession;
  provider: string;
  imgsz: number;
}

export async function loadYolo(url = "./models/yolov8n.onnx", imgsz = 640): Promise<YoloSession> {
  const wasm = await ort.InferenceSession.create(url, {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  if (typeof navigator !== "undefined" && "gpu" in navigator) {
    try {
      const gpuApi = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
      const adapter = gpuApi ? await gpuApi.requestAdapter() : null;
      if (adapter) {
        const gpu = await ort.InferenceSession.create(url, {
          executionProviders: ["webgpu"],
          graphOptimizationLevel: "all",
        });
        const probe = new ort.Tensor("float32", new Float32Array(3 * imgsz * imgsz), [1, 3, imgsz, imgsz]);
        const feeds: Record<string, ort.Tensor> = {};
        feeds[gpu.inputNames[0]] = probe;
        await Promise.race([
          gpu.run(feeds),
          new Promise((_, reject) => setTimeout(() => reject(new Error("webgpu probe timeout")), 2500)),
        ]);
        return { session: gpu, provider: "webgpu", imgsz };
      }
    } catch {
      /* WASM session below is the fallback. */
    }
  }
  return { session: wasm, provider: "wasm", imgsz };
}

function letterbox(src: HTMLCanvasElement, imgsz: number) {
  const scale = Math.min(imgsz / src.width, imgsz / src.height);
  const nw = Math.round(src.width * scale);
  const nh = Math.round(src.height * scale);
  const padX = Math.floor((imgsz - nw) / 2);
  const padY = Math.floor((imgsz - nh) / 2);
  const canvas = document.createElement("canvas");
  canvas.width = imgsz;
  canvas.height = imgsz;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "rgb(114,114,114)";
  ctx.fillRect(0, 0, imgsz, imgsz);
  ctx.drawImage(src, padX, padY, nw, nh);
  const img = ctx.getImageData(0, 0, imgsz, imgsz).data;
  const input = new Float32Array(3 * imgsz * imgsz);
  const plane = imgsz * imgsz;
  for (let i = 0; i < plane; i++) {
    input[i] = img[i * 4] / 255;
    input[plane + i] = img[i * 4 + 1] / 255;
    input[2 * plane + i] = img[i * 4 + 2] / 255;
  }
  return { input, scale, padX, padY };
}

function iou(a: Detection, b: Detection) {
  const ix1 = Math.max(a.x1, b.x1), iy1 = Math.max(a.y1, b.y1);
  const ix2 = Math.min(a.x2, b.x2), iy2 = Math.min(a.y2, b.y2);
  const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
  const uni = (a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter;
  return uni > 0 ? inter / uni : 0;
}

export async function detectVehicles(yolo: YoloSession, frame: HTMLCanvasElement, conf = 0.28): Promise<Detection[]> {
  const { input, scale, padX, padY } = letterbox(frame, yolo.imgsz);
  const tensor = new ort.Tensor("float32", input, [1, 3, yolo.imgsz, yolo.imgsz]);
  const feeds: Record<string, ort.Tensor> = {};
  feeds[yolo.session.inputNames[0]] = tensor;
  const out = await Promise.race([
    yolo.session.run(feeds),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("yolo timeout")), 4000)),
  ]);
  const tensorOut = out[yolo.session.outputNames[0]];
  const data = tensorOut.data as Float32Array;
  const dims = tensorOut.dims;
  // [1, 84, N] or [1, N, 84]
  let rows = 0;
  let cols = 0;
  let transposed = false;
  if (dims.length === 3 && dims[1] < dims[2]) {
    cols = dims[1];
    rows = dims[2];
    transposed = true;
  } else if (dims.length === 3) {
    rows = dims[1];
    cols = dims[2];
  } else {
    return [];
  }
  const dets: Detection[] = [];
  for (let i = 0; i < rows; i++) {
    const at = (c: number) => (transposed ? data[c * rows + i] : data[i * cols + c]);
    let best = 0;
    let bestId = 0;
    for (let c = 4; c < cols; c++) {
      const s = at(c);
      if (s > best) {
        best = s;
        bestId = c - 4;
      }
    }
    const cls = YOLO_VEHICLE[bestId];
    if (!cls || best < conf) continue;
    const cx = at(0), cy = at(1), w = at(2), h = at(3);
    const x1 = (cx - w / 2 - padX) / scale;
    const y1 = (cy - h / 2 - padY) / scale;
    const x2 = (cx + w / 2 - padX) / scale;
    const y2 = (cy + h / 2 - padY) / scale;
    dets.push({
      x1: Math.max(0, x1),
      y1: Math.max(0, y1),
      x2: Math.min(frame.width - 1, x2),
      y2: Math.min(frame.height - 1, y2),
      score: best,
      cls,
    });
  }
  dets.sort((a, b) => b.score - a.score);
  const keep: Detection[] = [];
  for (const d of dets) {
    if (keep.every((k) => iou(k, d) < 0.45)) keep.push(d);
  }
  return keep;
}
