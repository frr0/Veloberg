/**
 * Veloberg workout library: structured bike workouts and multi-week plans,
 * written for this app (no third-party content). Powers are fractions of FTP.
 *
 * Each workout is described with a few steps and turned into a .zwo document,
 * so the Ride Studio runs it through the same parser as an uploaded file.
 */
import { getLang } from '../../i18n';
import type { WorkoutCategory } from './zwoParser';

type Text = { en: string; it: string };

/** w: warm-up ramp, s: steady, i: repeats on/off, c: cool-down ramp, m: max effort. */
type Step =
  | ['w', number, number, number]
  | ['s', number, number]
  | ['i', number, number, number, number, number]
  | ['c', number, number, number]
  | ['m', number]
  /** Free effort: the trainer leaves the power to the rider. The number is the expected share of FTP (guide and load). */
  | ['f', number, number];

export interface LibraryWorkout {
  id: string;
  name: string;
  category: WorkoutCategory;
  description: Text;
  steps: Step[];
}

const min = (m: number) => Math.round(m * 60);

// Common warm-ups and cool-downs.
const WU10: Step = ['w', min(10), 0.45, 0.72];
const WU15: Step[] = [['w', min(12), 0.45, 0.72], ['i', 3, 30, 1.05, 60, 0.55]];
const CD8: Step = ['c', min(8), 0.65, 0.4];
const CD10: Step = ['c', min(10), 0.65, 0.4];

export const LIBRARY_WORKOUTS: LibraryWorkout[] = [
  // Recovery
  {
    id: 'rec-30',
    name: 'Recovery Spin 30',
    category: 'Recovery',
    description: {
      en: '30 easy minutes below 55% FTP to flush the legs the day after a hard session.',
      it: '30 minuti facili sotto il 55% FTP per sciogliere le gambe il giorno dopo una seduta dura.',
    },
    steps: [['w', min(5), 0.4, 0.5], ['s', min(20), 0.5], ['c', min(5), 0.5, 0.4]],
  },
  {
    id: 'rec-45-spin',
    name: 'Recovery 45 + Spin-ups',
    category: 'Recovery',
    description: {
      en: 'Easy riding with a few 20-second high-cadence spin-ups, light pressure on the pedals.',
      it: 'Pedalata facile con qualche accelerazione di 20 secondi ad alta cadenza, poca forza sui pedali.',
    },
    steps: [['w', min(8), 0.4, 0.55], ['s', min(10), 0.52], ['i', 5, 20, 0.7, 100, 0.5], ['s', min(12), 0.52], ['c', min(5), 0.5, 0.4]],
  },

  // Endurance
  {
    id: 'end-60',
    name: 'Endurance 60',
    category: 'Endurance',
    description: {
      en: 'One hour of steady Zone 2 (65-72% FTP): the base of every plan.',
      it: "Un'ora di Zona 2 costante (65-72% FTP): la base di ogni piano.",
    },
    steps: [WU10, ['s', min(20), 0.68], ['s', min(20), 0.71], ['c', min(10), 0.65, 0.45]],
  },
  {
    id: 'end-90',
    name: 'Endurance 90',
    category: 'Endurance',
    description: {
      en: '90 minutes in Zone 2. Keep it conversational, eat and drink as you would outdoors.',
      it: '90 minuti in Zona 2. Ritmo da conversazione, mangia e bevi come faresti fuori.',
    },
    steps: [WU10, ['s', min(35), 0.68], ['s', min(35), 0.71], ['c', min(10), 0.65, 0.45]],
  },
  {
    id: 'end-120',
    name: 'Long Endurance 2h',
    category: 'Endurance',
    description: {
      en: 'Two hours of aerobic riding, ideal outdoors on the weekend.',
      it: 'Due ore di pedalata aerobica, ideale fuori nel fine settimana.',
    },
    steps: [WU10, ['s', min(50), 0.68], ['s', min(50), 0.72], ['c', min(10), 0.65, 0.45]],
  },
  {
    id: 'end-75-bursts',
    name: 'Endurance 75 with Bursts',
    category: 'Endurance',
    description: {
      en: 'Zone 2 with six 1-minute tempo surges to keep the legs awake.',
      it: 'Zona 2 con sei accelerazioni di 1 minuto a ritmo medio per tenere sveglie le gambe.',
    },
    steps: [WU10, ['s', min(15), 0.68], ['i', 6, 60, 0.88, 300, 0.68], ['s', min(8), 0.68], ['c', min(6), 0.6, 0.4]],
  },

  // Tempo and sweet spot
  {
    id: 'tempo-3x15',
    name: 'Tempo 3x15',
    category: 'Sweet Spot',
    description: {
      en: 'Three 15-minute blocks at 80% FTP: muscular endurance without deep fatigue.',
      it: 'Tre blocchi da 15 minuti all\'80% FTP: resistenza muscolare senza troppa fatica.',
    },
    steps: [WU10, ['i', 3, min(15), 0.8, min(5), 0.55], CD8],
  },
  {
    id: 'ss-3x10',
    name: 'Sweet Spot 3x10',
    category: 'Sweet Spot',
    description: {
      en: 'Introductory sweet spot: 3 x 10 minutes at 88-90% FTP, 5 minutes easy between.',
      it: 'Sweet spot per iniziare: 3 x 10 minuti all\'88-90% FTP, 5 minuti facili tra uno e l\'altro.',
    },
    steps: [...WU15, ['i', 3, min(10), 0.89, min(5), 0.55], CD8],
  },
  {
    id: 'ss-3x12',
    name: 'Sweet Spot 3x12',
    category: 'Sweet Spot',
    description: {
      en: '3 x 12 minutes at 90% FTP. The workhorse session to raise FTP.',
      it: '3 x 12 minuti al 90% FTP. La seduta più utile per alzare la FTP.',
    },
    steps: [...WU15, ['i', 3, min(12), 0.9, min(5), 0.55], CD8],
  },
  {
    id: 'ss-2x20',
    name: 'Sweet Spot 2x20',
    category: 'Sweet Spot',
    description: {
      en: 'Two 20-minute blocks at 90% FTP. Stay seated and smooth.',
      it: 'Due blocchi da 20 minuti al 90% FTP. Resta seduto e pedala rotondo.',
    },
    steps: [...WU15, ['i', 2, min(20), 0.9, min(6), 0.55], CD10],
  },
  {
    id: 'ss-4x15',
    name: 'Sweet Spot 4x15',
    category: 'Sweet Spot',
    description: {
      en: 'One hour of sweet spot in four blocks: a big but controlled load.',
      it: "Un'ora di sweet spot in quattro blocchi: un carico alto ma controllato.",
    },
    steps: [...WU15, ['i', 4, min(15), 0.89, min(5), 0.55], CD8],
  },
  {
    id: 'ss-overunder',
    name: 'Sweet Spot Over-Unders',
    category: 'Sweet Spot',
    description: {
      en: '3 x 9 minutes alternating 2 minutes at 90% and 1 minute at 103% FTP.',
      it: '3 x 9 minuti alternando 2 minuti al 90% e 1 minuto al 103% FTP.',
    },
    steps: [
      ...WU15,
      ['i', 3, 120, 0.9, 60, 1.03], ['s', min(5), 0.55],
      ['i', 3, 120, 0.9, 60, 1.03], ['s', min(5), 0.55],
      ['i', 3, 120, 0.9, 60, 1.03],
      CD8,
    ],
  },

  // Threshold
  {
    id: 'th-4x8',
    name: 'Threshold 4x8',
    category: 'Threshold',
    description: {
      en: 'Four 8-minute efforts at 100% FTP with 4 minutes recovery.',
      it: 'Quattro sforzi da 8 minuti al 100% FTP con 4 minuti di recupero.',
    },
    steps: [...WU15, ['i', 4, min(8), 1.0, min(4), 0.55], CD8],
  },
  {
    id: 'th-3x12',
    name: 'Threshold 3x12',
    category: 'Threshold',
    description: {
      en: '3 x 12 minutes at 97-98% FTP: longer time at threshold.',
      it: '3 x 12 minuti al 97-98% FTP: più tempo alla soglia.',
    },
    steps: [...WU15, ['i', 3, min(12), 0.98, min(5), 0.55], CD8],
  },
  {
    id: 'th-2x20',
    name: 'Threshold 2x20',
    category: 'Threshold',
    description: {
      en: 'The classic: two 20-minute efforts at 95-97% FTP.',
      it: 'Il classico: due sforzi da 20 minuti al 95-97% FTP.',
    },
    steps: [...WU15, ['i', 2, min(20), 0.96, min(8), 0.55], CD10],
  },
  {
    id: 'th-overunder',
    name: 'Threshold Over-Unders',
    category: 'Threshold',
    description: {
      en: '4 x 9 minutes alternating 2 minutes at 95% and 1 minute at 108% FTP: teaches you to clear lactate.',
      it: '4 x 9 minuti alternando 2 minuti al 95% e 1 minuto al 108% FTP: insegna a smaltire il lattato.',
    },
    steps: [
      ...WU15,
      ['i', 3, 120, 0.95, 60, 1.08], ['s', min(4), 0.55],
      ['i', 3, 120, 0.95, 60, 1.08], ['s', min(4), 0.55],
      ['i', 3, 120, 0.95, 60, 1.08], ['s', min(4), 0.55],
      ['i', 3, 120, 0.95, 60, 1.08],
      CD8,
    ],
  },

  // VO2 max
  {
    id: 'vo2-5x4',
    name: 'VO2 Max 5x4',
    category: 'VO2 Max',
    description: {
      en: 'Five 4-minute efforts at 110% FTP, equal recovery. Hard: well rested only.',
      it: 'Cinque sforzi da 4 minuti al 110% FTP, recupero uguale. Duro: solo se riposato.',
    },
    steps: [...WU15, ['i', 5, min(4), 1.1, min(4), 0.5], CD10],
  },
  {
    id: 'vo2-6x2',
    name: 'VO2 Max 6x2',
    category: 'VO2 Max',
    description: {
      en: 'Six 2-minute efforts at 120% FTP: a good first VO2 session.',
      it: 'Sei sforzi da 2 minuti al 120% FTP: una buona prima seduta VO2.',
    },
    steps: [...WU15, ['i', 6, 120, 1.2, 180, 0.5], CD10],
  },
  {
    id: 'vo2-3030-3x10',
    name: 'VO2 30/30 3x10',
    category: 'VO2 Max',
    description: {
      en: 'Three sets of ten 30-second efforts at 125% FTP with 30 seconds easy.',
      it: 'Tre serie di dieci sforzi da 30 secondi al 125% FTP con 30 secondi facili.',
    },
    steps: [
      ...WU15,
      ['i', 10, 30, 1.25, 30, 0.5], ['s', min(5), 0.5],
      ['i', 10, 30, 1.25, 30, 0.5], ['s', min(5), 0.5],
      ['i', 10, 30, 1.25, 30, 0.5],
      CD10,
    ],
  },
  {
    id: 'vo2-4020-3x8',
    name: 'VO2 40/20 3x8',
    category: 'VO2 Max',
    description: {
      en: 'Three sets of eight 40-second efforts at 120% FTP with 20 seconds easy.',
      it: 'Tre serie di otto sforzi da 40 secondi al 120% FTP con 20 secondi facili.',
    },
    steps: [
      ...WU15,
      ['i', 8, 40, 1.2, 20, 0.5], ['s', min(5), 0.5],
      ['i', 8, 40, 1.2, 20, 0.5], ['s', min(5), 0.5],
      ['i', 8, 40, 1.2, 20, 0.5],
      CD10,
    ],
  },

  // Anaerobic and sprint
  {
    id: 'ana-6x1',
    name: 'Anaerobic 6x1',
    category: 'Sprint',
    description: {
      en: 'Six 1-minute efforts at 135% FTP with 4 minutes recovery.',
      it: 'Sei sforzi da 1 minuto al 135% FTP con 4 minuti di recupero.',
    },
    steps: [...WU15, ['i', 6, 60, 1.35, min(4), 0.5], CD10],
  },
  {
    id: 'sprint-8x15',
    name: 'Sprints 8x15s',
    category: 'Sprint',
    description: {
      en: 'Eight all-out 15-second sprints with full recovery, inside an endurance ride.',
      it: 'Otto sprint da 15 secondi a tutta con recupero completo, dentro una pedalata aerobica.',
    },
    steps: [
      ...WU15,
      ['s', min(5), 0.65],
      ['m', 15], ['s', 285, 0.55], ['m', 15], ['s', 285, 0.55], ['m', 15], ['s', 285, 0.55], ['m', 15], ['s', 285, 0.55],
      ['m', 15], ['s', 285, 0.55], ['m', 15], ['s', 285, 0.55], ['m', 15], ['s', 285, 0.55], ['m', 15], ['s', 285, 0.55],
      CD8,
    ],
  },

  // Tests
  {
    id: 'test-ramp',
    name: 'Ramp Test',
    category: 'Test',
    description: {
      en: '1-minute steps from 50% FTP, +6% each, until you cannot hold the power. New FTP is about 75% of the last full minute.',
      it: "Gradini da 1 minuto dal 50% FTP, +6% ciascuno, finché non tieni più la potenza. La nuova FTP è circa il 75% dell'ultimo minuto completo.",
    },
    steps: [
      ['w', min(5), 0.4, 0.5],
      ...Array.from({ length: 20 }, (_, k): Step => ['s', 60, Math.round((0.5 + k * 0.06) * 100) / 100]),
      ['c', min(5), 0.5, 0.35],
    ],
  },
  {
    id: 'test-20',
    name: '20-Minute FTP Test',
    category: 'Test',
    description: {
      en: 'Warm-up, a 5-minute hard effort, then 20 minutes as hard as you can hold. In the 20 minutes the trainer does not hold a power: you set the pace with your gears. FTP is about 95% of the 20-minute average.',
      it: 'Riscaldamento, 5 minuti forti, poi 20 minuti al massimo che riesci a tenere. Nei 20 minuti il rullo non impone una potenza: il ritmo lo decidi tu con i rapporti. La FTP è circa il 95% della media dei 20 minuti.',
    },
    steps: [...WU15, ['s', min(5), 1.1], ['s', min(10), 0.5], ['f', min(20), 1.0], CD10],
  },
];

export interface LibraryPlan {
  id: string;
  name: Text;
  level: Text;
  description: Text;
  /** Each week: [day offset from Monday (0-6), workout id]. */
  weeks: { focus: Text; days: [number, string][] }[];
}

const wk = (focusEn: string, focusIt: string, days: [number, string][]) => ({
  focus: { en: focusEn, it: focusIt },
  days,
});

export const LIBRARY_PLANS: LibraryPlan[] = [
  {
    id: 'plan-base-4',
    name: { en: 'Aerobic Base - 4 weeks', it: 'Base aerobica - 4 settimane' },
    level: { en: 'Beginner · 3-4 rides a week', it: 'Principiante · 3-4 uscite a settimana' },
    description: {
      en: 'Builds the aerobic engine with Zone 2 and a little tempo. The fourth week is lighter to absorb the work.',
      it: 'Costruisce il motore aerobico con Zona 2 e un po\' di ritmo medio. La quarta settimana è più leggera per assorbire il lavoro.',
    },
    weeks: [
      wk('Base', 'Base', [[1, 'end-60'], [3, 'end-75-bursts'], [5, 'end-90']]),
      wk('Base', 'Base', [[1, 'end-60'], [3, 'tempo-3x15'], [5, 'end-90'], [6, 'rec-30']]),
      wk('Base +', 'Base +', [[1, 'end-75-bursts'], [3, 'tempo-3x15'], [5, 'end-120'], [6, 'rec-30']]),
      wk('Recovery', 'Scarico', [[1, 'rec-45-spin'], [3, 'end-60'], [5, 'end-75-bursts']]),
    ],
  },
  {
    id: 'plan-ss-6',
    name: { en: 'Sweet Spot Build - 6 weeks', it: 'Costruzione sweet spot - 6 settimane' },
    level: { en: 'Intermediate · 4 rides a week', it: 'Intermedio · 4 uscite a settimana' },
    description: {
      en: 'Raises FTP with progressive sweet spot, one long ride a week and a lighter fourth week.',
      it: 'Alza la FTP con sweet spot progressivo, una uscita lunga a settimana e la quarta settimana più leggera.',
    },
    weeks: [
      wk('Sweet spot', 'Sweet spot', [[1, 'ss-3x10'], [3, 'end-60'], [4, 'tempo-3x15'], [6, 'end-90']]),
      wk('Sweet spot', 'Sweet spot', [[1, 'ss-3x12'], [3, 'end-60'], [4, 'ss-3x10'], [6, 'end-120']]),
      wk('Sweet spot +', 'Sweet spot +', [[1, 'ss-2x20'], [3, 'end-75-bursts'], [4, 'ss-overunder'], [6, 'end-120']]),
      wk('Recovery', 'Scarico', [[1, 'rec-45-spin'], [3, 'ss-3x10'], [5, 'end-60']]),
      wk('Sweet spot ++', 'Sweet spot ++', [[1, 'ss-4x15'], [3, 'end-60'], [4, 'ss-overunder'], [6, 'end-120']]),
      wk('Sweet spot ++', 'Sweet spot ++', [[1, 'ss-2x20'], [3, 'end-75-bursts'], [4, 'th-4x8'], [6, 'end-120']]),
    ],
  },
  {
    id: 'plan-ftp-8',
    name: { en: 'FTP Builder - 8 weeks', it: 'Aumenta la FTP - 8 settimane' },
    level: { en: 'Intermediate · 4-5 rides a week', it: 'Intermedio · 4-5 uscite a settimana' },
    description: {
      en: 'From sweet spot to threshold and VO2 max, two lighter weeks, and an FTP test at the end to measure the gain.',
      it: 'Dallo sweet spot alla soglia e al VO2 max, due settimane di scarico e un test FTP alla fine per misurare il miglioramento.',
    },
    weeks: [
      wk('Sweet spot', 'Sweet spot', [[1, 'ss-3x12'], [2, 'end-60'], [4, 'tempo-3x15'], [6, 'end-120']]),
      wk('Sweet spot', 'Sweet spot', [[1, 'ss-2x20'], [2, 'end-60'], [4, 'ss-overunder'], [6, 'end-120']]),
      wk('Threshold', 'Soglia', [[1, 'th-4x8'], [2, 'end-60'], [4, 'ss-4x15'], [5, 'rec-30'], [6, 'end-120']]),
      wk('Recovery', 'Scarico', [[1, 'rec-45-spin'], [3, 'ss-3x10'], [5, 'end-75-bursts']]),
      wk('Threshold', 'Soglia', [[1, 'th-3x12'], [2, 'end-60'], [4, 'vo2-6x2'], [6, 'end-120']]),
      wk('Threshold + VO2', 'Soglia + VO2', [[1, 'th-overunder'], [2, 'end-60'], [4, 'vo2-5x4'], [6, 'end-120']]),
      wk('Peak', 'Picco', [[1, 'th-2x20'], [2, 'end-60'], [4, 'vo2-3030-3x10'], [5, 'rec-30'], [6, 'end-90']]),
      wk('Recovery + test', 'Scarico + test', [[1, 'rec-45-spin'], [3, 'end-60'], [5, 'test-ramp']]),
    ],
  },
  {
    id: 'plan-vo2-3',
    name: { en: 'VO2 Max Block - 3 weeks', it: 'Blocco VO2 Max - 3 settimane' },
    level: { en: 'Advanced · 4 rides a week', it: 'Avanzato · 4 uscite a settimana' },
    description: {
      en: 'A short, hard block to lift your ceiling. Start it well rested, after a base or sweet spot phase.',
      it: 'Un blocco breve e duro per alzare il tuo limite. Inizialo riposato, dopo una fase di base o sweet spot.',
    },
    weeks: [
      wk('VO2', 'VO2', [[1, 'vo2-6x2'], [2, 'end-60'], [4, 'vo2-3030-3x10'], [6, 'end-90']]),
      wk('VO2 +', 'VO2 +', [[1, 'vo2-5x4'], [2, 'end-60'], [4, 'vo2-4020-3x8'], [6, 'end-120']]),
      wk('VO2 + sprint', 'VO2 + sprint', [[1, 'vo2-5x4'], [2, 'rec-30'], [4, 'ana-6x1'], [6, 'end-90']]),
    ],
  },
];

export const textOf = (text: Text): string => (getLang() === 'it' ? text.it : text.en);

export function findLibraryWorkout(id: string | undefined): LibraryWorkout | undefined {
  return id ? LIBRARY_WORKOUTS.find((w) => w.id === id) : undefined;
}

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

/** The workout as a .zwo document, for the Ride Studio parser. */
export function workoutToZwo(workout: LibraryWorkout): string {
  const body = workout.steps
    .map((step) => {
      switch (step[0]) {
        case 'w':
          return `    <Warmup Duration="${step[1]}" PowerLow="${fmt(step[2])}" PowerHigh="${fmt(step[3])}"/>`;
        case 's':
          return `    <SteadyState Duration="${step[1]}" Power="${fmt(step[2])}"/>`;
        case 'i':
          return `    <IntervalsT Repeat="${step[1]}" OnDuration="${step[2]}" OnPower="${fmt(step[3])}" OffDuration="${step[4]}" OffPower="${fmt(step[5])}"/>`;
        case 'c':
          return `    <Cooldown Duration="${step[1]}" PowerLow="${fmt(step[2])}" PowerHigh="${fmt(step[3])}"/>`;
        case 'm':
          return `    <MaxEffort Duration="${step[1]}"/>`;
        case 'f':
          return `    <FreeRide Duration="${step[1]}" Power="${fmt(step[2])}"/>`;
      }
    })
    .join('\n');
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<workout_file>
  <author>Veloberg</author>
  <name>${escape(workout.name)}</name>
  <description>${escape(textOf(workout.description))}</description>
  <sportType>bike</sportType>
  <workout>
${body}
  </workout>
</workout_file>`;
}

/** Total length in seconds, read from the steps. */
export function workoutDuration(workout: LibraryWorkout): number {
  return workout.steps.reduce((sum, step) => {
    if (step[0] === 'i') return sum + step[1] * (step[2] + step[4]);
    return sum + step[1];
  }, 0);
}
