import { FaceLandmarker, FilesetResolver, type FaceLandmarkerResult } from "@mediapipe/tasks-vision";

export interface LandmarkerHandle {
  detect: (source: HTMLVideoElement | HTMLCanvasElement, timestampMs: number) => FaceLandmarkerResult;
  backend: string;
  close: () => void;
}

const LOCAL_WASM = "/mediapipe/wasm";
const CDN_WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm";
const LOCAL_MODEL = "/models/face_landmarker.task";
const CDN_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

async function createWith(
  wasmPath: string,
  modelPath: string,
  delegate: "GPU" | "CPU",
): Promise<FaceLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(wasmPath);
  return FaceLandmarker.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath: modelPath,
      delegate,
    },
    runningMode: "VIDEO",
    numFaces: 1,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: true,
  });
}

export async function loadFaceLandmarker(): Promise<LandmarkerHandle> {
  const attempts: Array<{ wasm: string; model: string; delegate: "GPU" | "CPU"; label: string }> = [
    { wasm: LOCAL_WASM, model: LOCAL_MODEL, delegate: "GPU", label: "FaceLandmarker · local GPU" },
    { wasm: LOCAL_WASM, model: LOCAL_MODEL, delegate: "CPU", label: "FaceLandmarker · local CPU" },
    { wasm: CDN_WASM, model: CDN_MODEL, delegate: "GPU", label: "FaceLandmarker · CDN GPU" },
    { wasm: CDN_WASM, model: CDN_MODEL, delegate: "CPU", label: "FaceLandmarker · CDN CPU" },
    { wasm: CDN_WASM, model: LOCAL_MODEL, delegate: "CPU", label: "FaceLandmarker · hybrid CPU" },
  ];

  let lastError: unknown;
  for (const attempt of attempts) {
    try {
      const landmarker = await createWith(attempt.wasm, attempt.model, attempt.delegate);
      return {
        backend: attempt.label,
        detect: (source, timestampMs) => landmarker.detectForVideo(source, timestampMs),
        close: () => landmarker.close(),
      };
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Unable to load FaceLandmarker");
}

export function resultLandmarks(result: FaceLandmarkerResult) {
  const face = result.faceLandmarks[0];
  if (!face) return [];
  return face.map((point) => ({ x: point.x, y: point.y, z: point.z ?? 0 }));
}

export function resultMatrix(result: FaceLandmarkerResult): number[] | null {
  const matrix = result.facialTransformationMatrixes[0];
  if (!matrix?.data?.length) return null;
  return Array.from(matrix.data);
}
