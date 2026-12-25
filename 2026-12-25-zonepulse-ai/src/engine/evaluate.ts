// Shared evaluation harness used by the benchmark script (and reusable in tests).
import { NaivePipeline, ZonePulsePipeline, type Pipeline } from "./pipelines";
import { SceneRenderer, pointInPolygon } from "./scenes";
import type { Scenario, StageTimings } from "./types";

export interface ScenarioMetrics {
  gtIn: number; gtOut: number;
  predIn: number; predOut: number;
  crossingAbsError: number;
  inError: number; outError: number;
  framesWithFalseDetections: number;
  falseDetections: number;
  occupancyMAE: number;
  idSwitches: number;
  fragmentations: number;
  confirmedTracks: number;
}

export function runScenario(sc: Scenario, make: (s: Scenario) => Pipeline, timings?: StageTimings[]): ScenarioMetrics {
  const scene = new SceneRenderer(sc);
  const pipe = make(sc);
  let occErr = 0, occN = 0;
  let falseDet = 0, falseFrames = 0;
  const lastTrack = new Map<number, number>();
  const seenTracks = new Map<number, Set<number>>();
  let idSwitches = 0;
  const confirmedIds = new Set<number>();
  let last = { inCount: 0, outCount: 0 };
  let gtIn = 0, gtOut = 0;
  for (let f = 0; f < sc.frames; f++) {
    const gt = scene.step(false);
    const out = pipe.process(scene.rgba, f);
    if (timings) timings.push(out.timings);
    last = out;
    gtIn = gt.inCount; gtOut = gt.outCount;
    // Detections not near any ground-truth person are false detections.
    for (const bl of out.blobs) {
      const near = gt.people.some((p) => Math.hypot(p.x - bl.cx, p.y - bl.cy) < 16);
      if (!near) falseDet++;
    }
    if (out.blobs.some((bl) => !gt.people.some((p) => Math.hypot(p.x - bl.cx, p.y - bl.cy) < 16))) falseFrames++;
    // Zone occupancy vs ground truth (all people, including briefly occluded ones).
    for (const z of out.zones) {
      const zd = sc.zones.find((q) => q.id === z.id)!;
      const gtOcc = gt.people.filter((p) => pointInPolygon(p.x, p.y, zd.polygon)).length;
      occErr += Math.abs(z.occupancy - gtOcc); occN++;
    }
    // ID switches: nearest confirmed track per visible GT person (within 14 px), id change = switch.
    const confirmed = out.tracks.filter((t) => t.confirmed);
    confirmed.forEach((t) => confirmedIds.add(t.id));
    for (const p of gt.people) {
      if (!p.visible) continue;
      let best = -1, bd = 14;
      for (const t of confirmed) {
        if (t.coasting) continue;
        const d = Math.hypot(t.x - p.x, t.y - p.y);
        if (d < bd) { bd = d; best = t.id; }
      }
      if (best < 0) continue;
      const prev = lastTrack.get(p.id);
      if (prev !== undefined && prev !== best) idSwitches++;
      lastTrack.set(p.id, best);
      if (!seenTracks.has(p.id)) seenTracks.set(p.id, new Set());
      seenTracks.get(p.id)!.add(best);
    }
  }
  let frag = 0;
  for (const s of seenTracks.values()) frag += Math.max(0, s.size - 1);
  const inError = last.inCount - gtIn, outError = last.outCount - gtOut;
  return {
    gtIn, gtOut, predIn: last.inCount, predOut: last.outCount,
    crossingAbsError: Math.abs(inError) + Math.abs(outError), inError, outError,
    framesWithFalseDetections: falseFrames, falseDetections: falseDet,
    occupancyMAE: occN ? occErr / occN : 0,
    idSwitches, fragmentations: frag, confirmedTracks: confirmedIds.size,
  };
}

export const makeNaive = (s: Scenario) => new NaivePipeline(s);
export const makeZonePulse = (s: Scenario) => new ZonePulsePipeline(s);
