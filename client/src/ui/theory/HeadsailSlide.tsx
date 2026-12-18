import { jibAllowances } from '../../scene/boat/jibSheets'
import { spinTrim } from '../../scene/boat/sail'
import { Boat, Stage, type BadgeTone } from './diagram'
import { PI, clamp, relativeWind, sailLook, track } from './math'
import { cueAt, useLesson, useSeconds } from './useSeconds'
import { ControlCallout, type SheetControl } from './ControlCallout'
import { FigureCopy } from './widgets'

const DUR = 16.4

const CUES: { t: number; text: string; title: string; detail: string; tone: BadgeTone }[] = [
  { t: 0, text: 'The mainsheet runs through the traveler at the stern.', title: 'Main', detail: 'One sheet', tone: 'tack' },
  {
    t: 3.4,
    text: 'Both sheets meet at the jib clew. Wind from port blows it to starboard.',
    title: 'Jib',
    detail: 'Two sheets',
    tone: 'ok',
  },
  {
    t: 6.8,
    text: 'Trim the starboard sheet until the jib stops luffing. Leave the port sheet slack.',
    title: 'Jib',
    detail: 'Trim to leeward',
    tone: 'ok',
  },
  {
    t: 10.4,
    text: 'Set the spinnaker. The windward guy controls the pole. The leeward sheet trims the free corner.',
    title: 'Spinnaker',
    detail: 'Guy and sheet',
    tone: 'gybe',
  },
  {
    t: 13.6,
    text: 'As you bear away, haul the guy to square the pole and ease the sheet. The crew swaps sides on a gybe.',
    title: 'Spinnaker',
    detail: 'Square the pole',
    tone: 'gybe',
  },
]

const BEATS = CUES.map((cue) => cue.text)

function calloutAt(time: number, port: number, starboard: number): {
  highlight: readonly SheetControl[]
  sail: 'main' | 'jib' | 'spin'
  port: number
  starboard: number
  main: number
} {
  if (time < 3.4) return { highlight: ['main'], sail: 'main', port, starboard, main: 0.55 }
  if (time < 6.8) return { highlight: ['port', 'starboard'], sail: 'jib', port, starboard, main: 0.4 }
  if (time < 10.4) return { highlight: ['starboard'], sail: 'jib', port, starboard, main: 0.4 }
  if (time < 13.6) return { highlight: ['port', 'starboard'], sail: 'spin', port, starboard, main: 0.18 }
  return { highlight: ['port', 'starboard'], sail: 'spin', port, starboard, main: 0.18 }
}

function poseAt(time: number) {
  const t = clamp(time, 0, DUR)
  const cue = cueAt(CUES, t)
  const windFrom = track(t, [
    { t: 0, v: -1.05 },
    { t: 10.4, v: -1.05 },
    { t: 11.8, v: -2.05 },
    { t: 13.6, v: -2.05 },
    { t: 15.6, v: -PI },
    { t: DUR, v: -PI },
  ])
  const boom = track(t, [
    { t: 0, v: 0.62 },
    { t: 10.4, v: 0.66 },
    { t: 12.4, v: 1.22 },
    { t: DUR, v: 1.22 },
  ])
  const jibStbd = track(t, [{ t: 0, v: 0.15 }, { t: 6.8, v: 0.18 }, { t: 8.8, v: 0.86 }])
  const spinPort = track(t, [{ t: 0, v: 0.22 }, { t: 13.6, v: 0.22 }, { t: 15.6, v: 1 }])
  const spinStbd = track(t, [{ t: 0, v: 0.72 }, { t: 13.6, v: 0.72 }, { t: 15.6, v: 0.35 }])
  const kite = spinTrim(spinPort, spinStbd, -1)
  const look = sailLook(relativeWind(windFrom, 0), boom)
  return {
    t,
    windFrom,
    boom,
    look,
    cue,
    clew: Math.min(Math.abs(windFrom), jibAllowances(0, jibStbd).max),
    jibLuff: track(t, [
      { t: 0, v: 0.9 },
      { t: 6.8, v: 0.85 },
      { t: 8.6, v: 0.08 },
      { t: DUR, v: 0.08 },
    ]),
    jibSet: track(t, [
      { t: 0, v: 0 },
      { t: 3.4, v: 0 },
      { t: 4.2, v: 1 },
      { t: 10.4, v: 1 },
      { t: 11.3, v: 0 },
      { t: DUR, v: 0 },
    ]),
    jibPort: 0,
    jibStbd,
    spinSet: track(t, [
      { t: 0, v: 0 },
      { t: 11.3, v: 0 },
      { t: 12, v: 1 },
      { t: DUR, v: 1 },
    ]),
    spinCenter: kite.center,
    spinHalf: kite.half,
    spinPort,
    spinStbd,
    spinLuff: 0.06,
  }
}

export function HeadsailSlide() {
  const { time, reduced, seek } = useLesson()
  const { time: flutter } = useSeconds(!reduced)
  const pose = poseAt(time)
  const headsailLuff = pose.spinSet > pose.jibSet ? pose.spinLuff : pose.jibLuff
  const spin = pose.t >= 10.4
  const callout = calloutAt(pose.t, spin ? pose.spinPort : pose.jibPort, spin ? pose.spinStbd : pose.jibStbd)
  return (
    <>
      <Stage
        time={flutter}
        windFrom={pose.windFrom}
        controls={
          <ControlCallout
            highlight={callout.highlight}
            sail={callout.sail}
            port={callout.port}
            main={callout.main}
            starboard={callout.starboard}
          />
        }
        badge={{ tone: pose.cue.tone, title: pose.cue.title, detail: pose.cue.detail }}
        progress={{
          time: pose.t,
          duration: DUR,
          marks: CUES.map((cue) => cue.t),
          caption: pose.cue.text,
          onSeek: seek,
        }}
      >
        <Boat
          heading={0}
          boom={pose.boom}
          time={flutter}
          speed={pose.look.speed}
          luff={pose.look.luff}
          stall={pose.look.stall}
          windFrom={pose.windFrom}
          headsail="sheets"
          jibSet={pose.jibSet}
          spinSet={pose.spinSet}
          clew={pose.clew}
          spinCenter={pose.spinCenter}
          spinHalf={pose.spinHalf}
          jibPort={pose.jibPort}
          jibStbd={pose.jibStbd}
          spinPort={pose.spinPort}
          spinStbd={pose.spinStbd}
          headsailLuff={headsailLuff}
        />
      </Stage>
      <FigureCopy reduced={reduced} caption={pose.cue.text} beats={BEATS} />
    </>
  )
}
