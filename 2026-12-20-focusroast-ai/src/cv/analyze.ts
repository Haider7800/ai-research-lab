import type { BoundingBox, FrameAnalysis, HeadPose, Landmark, FocusState } from "../types";

const NOSE = 1;
const FOREHEAD = 10;
const CHIN = 152;
const LEFT_EYE_OUTER = 33;
const RIGHT_EYE_OUTER = 263;
const LEFT_IRIS = 468;
const RIGHT_IRIS = 473;
const LEFT_EYE_INNER = 133;
const RIGHT_EYE_INNER = 362;
const LEFT_CHEEK = 234;
const RIGHT_CHEEK = 454;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function boundingBoxFromLandmarks(landmarks: Landmark[]): BoundingBox | null {
  if (landmarks.length === 0) return null;
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const point of landmarks) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  const padX = (maxX - minX) * 0.12;
  const padY = (maxY - minY) * 0.16;
  return {
    x: clamp(minX - padX, 0, 1),
    y: clamp(minY - padY, 0, 1),
    w: clamp(maxX - minX + padX * 2, 0, 1),
    h: clamp(maxY - minY + padY * 2, 0, 1),
  };
}

export function poseFromMatrix(matrix: number[]): HeadPose | null {
  if (matrix.length < 16) return null;
  const r02 = matrix[8] ?? 0;
  const r12 = matrix[9] ?? 0;
  const r22 = matrix[10] ?? 0;
  const r10 = matrix[1] ?? 0;
  const r11 = matrix[5] ?? 0;
  const pitch = radToDeg(Math.asin(clamp(-r12, -1, 1)));
  const yaw = radToDeg(Math.atan2(r02, r22));
  const roll = radToDeg(Math.atan2(r10, r11));
  return { yaw, pitch, roll, gazeX: 0, gazeY: 0 };
}

function landmark(landmarks: Landmark[], index: number): Landmark | null {
  return landmarks[index] ?? null;
}

export function poseFromLandmarks(landmarks: Landmark[]): HeadPose | null {
  const nose = landmark(landmarks, NOSE);
  const forehead = landmark(landmarks, FOREHEAD);
  const chin = landmark(landmarks, CHIN);
  const leftEye = landmark(landmarks, LEFT_EYE_OUTER);
  const rightEye = landmark(landmarks, RIGHT_EYE_OUTER);
  const leftCheek = landmark(landmarks, LEFT_CHEEK);
  const rightCheek = landmark(landmarks, RIGHT_CHEEK);
  if (!nose || !forehead || !chin || !leftEye || !rightEye || !leftCheek || !rightCheek) {
    return null;
  }

  const midEyeX = (leftEye.x + rightEye.x) / 2;
  const midEyeY = (leftEye.y + rightEye.y) / 2;
  const faceWidth = Math.max(0.001, Math.abs(rightCheek.x - leftCheek.x));
  const faceHeight = Math.max(0.001, chin.y - forehead.y);
  const yaw = clamp(((nose.x - midEyeX) / faceWidth) * 90, -70, 70);
  const noseRel = (nose.y - forehead.y) / faceHeight;
  const pitch = clamp((0.58 - noseRel) * 110, -55, 45);
  const roll = radToDeg(Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x));

  let gazeX = 0;
  let gazeY = 0;
  const leftIris = landmark(landmarks, LEFT_IRIS);
  const rightIris = landmark(landmarks, RIGHT_IRIS);
  const leftInner = landmark(landmarks, LEFT_EYE_INNER);
  const rightInner = landmark(landmarks, RIGHT_EYE_INNER);
  if (leftIris && rightIris && leftInner && rightInner) {
    const leftSpan = Math.max(0.001, leftInner.x - leftEye.x);
    const rightSpan = Math.max(0.001, rightEye.x - rightInner.x);
    const leftGaze = ((leftIris.x - leftEye.x) / leftSpan - 0.5) * 2;
    const rightGaze = ((rightIris.x - rightInner.x) / rightSpan - 0.5) * 2;
    gazeX = clamp((leftGaze + rightGaze) / 2, -1.5, 1.5);
    const leftEyeH = Math.max(0.001, Math.abs(leftInner.y - leftEye.y) + 0.02);
    gazeY = clamp(((leftIris.y + rightIris.y) / 2 - midEyeY) / leftEyeH, -1.5, 1.5);
  }

  return { yaw, pitch, roll, gazeX, gazeY };
}

export function classifyPose(pose: HeadPose | null, facePresent: boolean): FocusState {
  if (!facePresent || !pose) return "absent";
  const lookingDown = pose.pitch < -15 || pose.gazeY > 0.55;
  const heavyTilt = Math.abs(pose.roll) > 20 && pose.pitch < -6;
  if (lookingDown || heavyTilt) return "slouching";
  const turnedAway = Math.abs(pose.yaw) > 20 || Math.abs(pose.gazeX) > 0.42;
  if (turnedAway) return "looking_away";
  return "focused";
}

export function analyzeLandmarks(
  landmarks: Landmark[],
  matrix: number[] | null,
  source: FrameAnalysis["source"],
): FrameAnalysis {
  if (landmarks.length === 0) {
    return {
      state: "absent",
      facePresent: false,
      pose: null,
      landmarks: [],
      box: null,
      source,
    };
  }

  const matrixPose = matrix ? poseFromMatrix(matrix) : null;
  const landmarkPose = poseFromLandmarks(landmarks);
  const pose = matrixPose && landmarkPose
    ? {
        yaw: matrixPose.yaw * 0.65 + landmarkPose.yaw * 0.35,
        pitch: matrixPose.pitch * 0.65 + landmarkPose.pitch * 0.35,
        roll: matrixPose.roll * 0.65 + landmarkPose.roll * 0.35,
        gazeX: landmarkPose.gazeX,
        gazeY: landmarkPose.gazeY,
      }
    : (matrixPose ?? landmarkPose);

  return {
    state: classifyPose(pose, true),
    facePresent: true,
    pose,
    landmarks,
    box: boundingBoxFromLandmarks(landmarks),
    source,
  };
}

export function smoothPose(previous: HeadPose | null, next: HeadPose | null, alpha = 0.35): HeadPose | null {
  if (!next) return previous;
  if (!previous) return next;
  return {
    yaw: previous.yaw + (next.yaw - previous.yaw) * alpha,
    pitch: previous.pitch + (next.pitch - previous.pitch) * alpha,
    roll: previous.roll + (next.roll - previous.roll) * alpha,
    gazeX: previous.gazeX + (next.gazeX - previous.gazeX) * alpha,
    gazeY: previous.gazeY + (next.gazeY - previous.gazeY) * alpha,
  };
}

export function isDistracted(state: FocusState): boolean {
  return state === "slouching" || state === "looking_away" || state === "absent";
}

export function stateLabel(state: FocusState): string {
  switch (state) {
    case "focused":
      return "Focused";
    case "slouching":
      return "Slouching";
    case "looking_away":
      return "Looking away";
    case "absent":
      return "Left desk";
    default:
      return "Standby";
  }
}
