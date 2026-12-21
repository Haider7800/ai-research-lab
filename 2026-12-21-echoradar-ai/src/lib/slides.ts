export interface MissionSlide {
  code: string
  title: string
  detail: string
}

export const MISSION_SLIDES: MissionSlide[] = [
  {
    code: 'MD-01',
    title: 'ORBITAL SWEEP',
    detail: 'Near-field contact map inside 1.2 m of the laptop array.',
  },
  {
    code: 'MD-02',
    title: 'VECTOR LOCK',
    detail: 'Hold radial velocity while the Doppler gate stays open.',
  },
  {
    code: 'MD-03',
    title: 'RANGE GATE',
    detail: 'Separate approaching energy from receding sidebands.',
  },
  {
    code: 'MD-04',
    title: 'SILENT HAND-OFF',
    detail: 'Contactless control with no camera and no cloud model.',
  },
  {
    code: 'MD-05',
    title: 'EXTRACT',
    detail: 'Double-swipe to stamp the deck and fire a sonar ping.',
  },
]
