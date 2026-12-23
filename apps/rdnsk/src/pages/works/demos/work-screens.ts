import type { Scope, Signal } from "@stratum/core";
import { type Frame, Frames } from "./screen-frames";

// As telas de trabalho de empresa, todas com dado inventado. As imagens ficam em public/works/<obra>/private/, fora do
// git: só entram no site quando a empresa autorizar. O painel que já é público no README do perfil (cover.jpg) é a exceção.

const WIDE = 16 / 9;

const M4LABS: readonly Frame[] = [
  {
    src: "/works/m4labs/private/hub.jpg",
    label: "Hub",
    alt: "The hub: a greeting and four doors, Nodal, Tino, Documentation and IT",
  },
  {
    src: "/works/m4labs/private/hub-menu.jpg",
    label: "Menu",
    alt: "The same hub with the side menu open, one line for each product",
  },
  {
    src: "/works/m4labs/private/era0.jpg",
    label: "Before",
    alt: "The 2025 wireframe, by another developer: a side menu, the day's indicators and the next appointments",
  },
  {
    src: "/works/m4labs/private/era1.jpg",
    label: "May",
    alt: "The Next.js version: a mountain at night for the career level, with indicators and patient satisfaction beside it",
  },
  {
    src: "/works/m4labs/private/era2.jpg",
    label: "July",
    alt: "The SvelteKit version, in stone and bronze: the mountain in daylight takes the left third of the screen",
  },
  {
    src: "/works/m4labs/private/era3.jpg",
    label: "September",
    alt: "The React version: a grid of cards, with new patients in a radial chart",
  },
  {
    src: "/works/m4labs/private/era4.jpg",
    label: "October",
    alt: "The almost colorless version: the next appointment large on the left and the day on a ruler",
  },
  {
    src: "/works/m4labs/cover.jpg",
    label: "Now",
    alt: "The dashboard today, with fictional data: monthly billing as bars, the day on a clock face, career level on a mountain, and the patient list",
  },
];

export function M4LabsMonitor(
  scope: Scope,
  chapter: Signal<number>,
): HTMLElement {
  return Frames(scope, chapter, {
    frames: M4LABS,
    script: [0, 1, [2, 3, 4, 5, 6, 7], 7, 0],
    ratio: WIDE,
  });
}

const NODAL: readonly Frame[] = [
  {
    src: "/works/m4labs/private/nodal-home.jpg",
    label: "Home",
    alt: "The doctor's home: billing as bars, the day on a clock face, career as a mountain and the patient list",
  },
  {
    src: "/works/m4labs/private/nodal-day.jpg",
    label: "Day",
    alt: "The day as an arc, with the next patient and the time left in the middle",
  },
  {
    src: "/works/m4labs/private/nodal-billing.jpg",
    label: "Billing",
    alt: "The month's billing by source, against the year, and visits by insurer in rings of dots",
  },
  {
    src: "/works/m4labs/private/nodal-career.jpg",
    label: "Career",
    alt: "Career levels drawn as steps, with the points missing for the next one",
  },
  {
    src: "/works/m4labs/private/nodal-patients.jpg",
    label: "Patients",
    alt: "A patient list in large type, searchable by name or record number",
  },
  {
    src: "/works/m4labs/private/nodal-android.jpg",
    label: "Android",
    alt: "The Android app on four phones: home in the dark and light themes, career levels and patient satisfaction",
  },
];

export function NodalMonitor(
  scope: Scope,
  chapter: Signal<number>,
): HTMLElement {
  return Frames(scope, chapter, {
    frames: NODAL,
    script: [0, 1, [2, 3], 5, 4],
    ratio: WIDE,
  });
}

const CONSULTATION: readonly Frame[] = [
  {
    src: "/works/m4labs/private/visit-start.jpg",
    label: "Start",
    alt: "The start of a visit: diagnosis, treatment and history on the left, an empty note in the middle",
  },
  {
    src: "/works/m4labs/private/visit-listening.jpg",
    clip: "/works/m4labs/private/visit.mp4",
    label: "Listening",
    alt: "The visit being transcribed on the right as the patient talks",
  },
  {
    src: "/works/m4labs/private/visit-question.jpg",
    label: "Question",
    alt: "The patient mentions a reaction to a drug, the record says no allergies, and the screen asks which one to keep",
  },
];

export function ConsultationMonitor(
  scope: Scope,
  chapter: Signal<number>,
): HTMLElement {
  return Frames(scope, chapter, {
    frames: CONSULTATION,
    script: [1, 2, 2, 0, 0],
    ratio: WIDE,
  });
}

const SALINA: readonly Frame[] = [
  {
    src: "/works/m4labs/private/salina-room.jpg",
    clip: "/works/m4labs/private/salina-room.mp4",
    label: "Room",
    alt: "The infusion room as a floor plan: boxes, chairs and beds, with initials and the time left for each patient",
  },
  {
    src: "/works/m4labs/private/salina-refused.jpg",
    clip: "/works/m4labs/private/salina-refused.mp4",
    label: "Wrong bag",
    alt: "The wristband checks and the bag doesn't: the tablet says the bag belongs to another patient",
  },
  {
    src: "/works/m4labs/private/salina-day.jpg",
    label: "Day",
    alt: "One patient's day on a ruler, with a lane for each dose and the time left",
  },
  {
    src: "/works/m4labs/private/salina-infusion.jpg",
    label: "Infusion",
    alt: "The bag that is running, drawn half full and joined by its tube to the dose on the list",
  },
];

export function SalinaTablet(
  scope: Scope,
  chapter: Signal<number>,
): HTMLElement {
  return Frames(scope, chapter, {
    frames: SALINA,
    script: [0, 0, 1, 2, 3],
    ratio: 1.6,
  });
}

const TINO: readonly Frame[] = [
  {
    src: "/works/m4labs/private/tino-wheel.jpg",
    clip: "/works/m4labs/private/tino.mp4",
    label: "Wheel",
    alt: "Eleven areas of the back office as petals of a stained-glass wheel",
  },
];

export function TinoMonitor(
  scope: Scope,
  chapter: Signal<number>,
): HTMLElement {
  return Frames(scope, chapter, {
    frames: TINO,
    script: [0],
    ratio: WIDE,
  });
}

const CONTROL_ROOM: readonly Frame[] = [
  {
    src: "/works/m4labs/private/control-board.jpg",
    label: "Board",
    alt: "The platform drawn as a circuit board: apps on the left, services as chips, the hospital system in the center",
  },
  {
    src: "/works/m4labs/private/control-health.jpg",
    label: "Health",
    alt: "Services and panels with their state over the last hours, one of them down",
  },
  {
    src: "/works/m4labs/private/control-access.jpg",
    label: "Access",
    alt: "Sign-ins by day, by hour of the week and by person, with fictional names",
  },
];

export function ControlRoomMonitor(
  scope: Scope,
  chapter: Signal<number>,
): HTMLElement {
  return Frames(scope, chapter, {
    frames: CONTROL_ROOM,
    script: [0, 1, 2],
    ratio: WIDE,
  });
}

const INTERLOCK: readonly Frame[] = [
  {
    src: "/works/m4labs/private/interlock-shape.jpg",
    label: "Shape",
    alt: "The geometry page: cards with concave corners that fit into each other",
  },
  {
    src: "/works/m4labs/private/interlock-color.jpg",
    label: "Color",
    alt: "The palette: stone and coal neutrals, and one accent for each area",
  },
  {
    src: "/works/m4labs/private/interlock-icons.jpg",
    label: "Icons",
    alt: "Hand-drawn icons, each with its gesture",
  },
  {
    src: "/works/m4labs/private/interlock-controls.jpg",
    label: "Controls",
    alt: "Buttons, fields and states, in compact and comfortable sizes",
  },
];

export function InterlockBoard(
  scope: Scope,
  chapter: Signal<number>,
): HTMLElement {
  return Frames(scope, chapter, {
    frames: INTERLOCK,
    script: [0, 0, 1, 2, 3],
    ratio: 1.35,
  });
}

const RODOAPP: readonly Frame[] = [
  {
    src: "/works/rodoapp/private/0.jpg",
    label: "Empty",
    alt: "The invoice form at the start: one card open, the other four locked",
  },
  {
    src: "/works/rodoapp/private/1.jpg",
    label: "Key",
    alt: "With the invoice key typed in, the supplier is found and the purchase order is still missing",
  },
  {
    src: "/works/rodoapp/private/2.jpg",
    label: "Order",
    alt: "With the purchase order chosen, two more cards unlock and two of the four items are matched",
  },
  {
    src: "/works/rodoapp/private/3.jpg",
    label: "Complete",
    alt: "All five cards complete, with the cost split and the payment terms filled in",
  },
];

export function RodoAppMonitor(
  scope: Scope,
  chapter: Signal<number>,
): HTMLElement {
  return Frames(scope, chapter, {
    frames: RODOAPP,
    script: [3, [0, 1, 2, 3], 2],
    ratio: 1600 / 940,
  });
}
