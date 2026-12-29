import { CLASS_DIMS, type CameraModel } from "./types";

export function horizonRow(cam: CameraModel, pitch = cam.pitchRad): number {
  return cam.cy - cam.fy * Math.tan(pitch);
}

export function pitchFromHorizon(cam: CameraModel, horizonV: number): number {
  return Math.atan((cam.cy - horizonV) / cam.fy);
}

function rayToVehicle(u: number, v: number, cam: CameraModel, pitch: number): [number, number, number] {
  const x = (u - cam.cx) / cam.fx;
  const y = (v - cam.cy) / cam.fy;
  const z = 1;
  const c = Math.cos(pitch);
  const s = Math.sin(pitch);
  return [x, y * c + z * s, -y * s + z * c];
}

export function groundBev(u: number, v: number, cam: CameraModel, pitch = cam.pitchRad): [number, number] | null {
  const ray = rayToVehicle(u, v, cam, pitch);
  if (ray[1] <= 1e-6) return null;
  const t = cam.cameraHeightM / ray[1];
  const x = t * ray[0];
  const z = t * ray[2];
  if (!Number.isFinite(x) || !Number.isFinite(z) || z <= 0.3 || z > 200) return null;
  return [x, z];
}

export function groundDistance(u: number, v: number, cam: CameraModel, pitch = cam.pitchRad): number | null {
  const bev = groundBev(u, v, cam, pitch);
  return bev ? bev[1] : null;
}

export function sizePrior(boxW: number, boxH: number, cls: string, cam: CameraModel): number | null {
  const dims = CLASS_DIMS[cls] ?? CLASS_DIMS.car;
  const zH = boxH > 2 ? (cam.fy * dims[0]) / boxH : null;
  const zW = boxW > 2 ? (cam.fx * dims[1]) / boxW : null;
  const aspect = boxW / Math.max(boxH, 1);
  let z: number | null = null;
  if (zH && zW) {
    if (aspect > 2.2) z = 0.35 * zH + 0.65 * zW;
    else if (aspect < 0.7) z = 0.75 * zH + 0.25 * zW;
    else z = 0.6 * zH + 0.4 * zW;
  } else z = zH ?? zW;
  if (z == null || z <= 0.3 || z > 200) return null;
  return z;
}
