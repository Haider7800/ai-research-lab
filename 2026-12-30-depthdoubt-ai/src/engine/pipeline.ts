import { groundBev, groundDistance, sizePrior } from "./geometry";
import { fcwState, fuseCues, leadVehicle } from "./fusion";
import { estimateLanes } from "./lanes";
import type { CameraModel, Detection, FrameResult, VehicleEstimate } from "./types";

const EGO_HALF = 1.7;

export function runDepthDoubt(
  image: ImageData,
  detections: Detection[],
  camera: CameraModel,
  closingByTrack: Map<number, number>,
): FrameResult {
  const t0 = performance.now();
  const lane = estimateLanes(image, camera);
  const cam = { ...camera, pitchRad: lane.confidence >= 0.28 ? lane.pitchRad : camera.pitchRad };
  const vehicles: VehicleEstimate[] = detections.map((det) => {
    const u = 0.5 * (det.x1 + det.x2);
    const v = det.y2;
    const zGround = groundDistance(u, v, cam);
    const zSize = sizePrior(det.x2 - det.x1, det.y2 - det.y1, det.cls, cam);
    const cues = [
      {
        name: "ground",
        distanceM: zGround ?? NaN,
        sigmaM: 0.1 * (zGround ?? 20) + (lane.confidence < 0.28 ? 0.8 : 0.25),
        valid: zGround != null,
      },
      {
        name: "size",
        distanceM: zSize ?? NaN,
        sigmaM: 0.16 * (zSize ?? 20) + 0.6,
        valid: zSize != null,
      },
    ];
    const fused = fuseCues(cues);
    let doubt = fused.doubt;
    let low = fused.lowConfidence;
    if (lane.confidence < 0.28) {
      doubt = Math.min(1, doubt + 0.12);
      low = true;
    }
    const naive = groundDistance(u, v, camera, camera.pitchRad) ?? NaN;
    const bev = groundBev(u, v, cam);
    let x = 0;
    let z = fused.fused;
    if (bev && Number.isFinite(fused.fused) && bev[1] > 0.3) {
      const scale = fused.fused / bev[1];
      x = bev[0] * scale;
      z = fused.fused;
    } else if (Number.isFinite(fused.fused)) {
      x = ((det.x1 + det.x2) / 2 - cam.cx) / cam.fx * fused.fused;
    }
    return {
      detection: det,
      naiveM: naive,
      fusedM: fused.fused,
      bandLowM: fused.low,
      bandHighM: fused.high,
      doubt,
      cues,
      bevX: x,
      bevZ: z,
      inEgoLane: Math.abs(x) <= EGO_HALF && Number.isFinite(z),
      lowConfidence: low,
    };
  });
  const lead = leadVehicle(vehicles);
  const closing = lead?.detection.trackId != null ? closingByTrack.get(lead.detection.trackId) ?? null : null;
  const fcw = fcwState(lead, closing);
  const frameDoubt = vehicles.length
    ? vehicles.reduce((s, v) => s + v.doubt, 0) / vehicles.length
    : lane.confidence > 0.3 ? 0 : 0.6;
  return {
    vehicles,
    lane,
    fcw: fcw.state,
    leadM: lead ? lead.fusedM : null,
    leadTtc: fcw.ttc,
    frameDoubt: lane.confidence < 0.28 ? Math.max(frameDoubt, 0.45) : frameDoubt,
    latencyMs: performance.now() - t0,
  };
}
