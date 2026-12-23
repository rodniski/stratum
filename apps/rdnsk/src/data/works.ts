import type { PlaceId } from "./places";
import type { ProseSection } from "./prose-types";

export type WorkObjectId =
  | "m4labs"
  | "nodal"
  | "consultation"
  | "salina"
  | "tino"
  | "control-room"
  | "interlock"
  | "rodoapp"
  | "iris"
  | "folio"
  | "anvil";

export interface WorkEntry {
  readonly slug: string;
  readonly title: string;
  readonly year: number;
  readonly order: number;
  readonly line: string;
  readonly place: PlaceId;
  readonly partOf?: string;
  readonly audience?: string;
  readonly object: WorkObjectId;
  readonly role: string;
  readonly stack: readonly string[];
  readonly link?: string;
  readonly draft?: boolean;
  readonly sections: readonly ProseSection[];
}

export const WORKS: readonly WorkEntry[] = [
  {
    slug: "m4labs",
    title: "M4Labs",
    year: 2025,
    order: 1,
    line: "One platform, a product for each person in the clinic",
    place: "med4u",
    object: "m4labs",
    role: "Design and code, on a small team",
    stack: ["Go", "TypeScript", "React", "TanStack", "Protobuf", "Kotlin", "Swift"],
    draft: true,
    sections: [
      {
        blocks: [
          {
            kind: "p",
            html: "I'm a software engineer at <strong>Grupo Med4U</strong>, which runs oncology clinics in Brazil. M4Labs is its platform. You sign in once and land on a hub, and each door opens a product made for one kind of person. Every name and number on these screens is fictional.",
          },
        ],
      },
      {
        heading: "A door for each person",
        blocks: [
          {
            kind: "p",
            html: '<a href="/works/nodal">Nodal</a> is for doctors, on the web, iOS and Android. During the visit it becomes the <a href="/works/consultation">consultation</a>. <a href="/works/tino">Tino</a> is for the back office. The <a href="/works/control-room">control room</a> is for IT. TVs show the nursing and pharmacy teams who is waiting. <a href="/works/salina">Salina</a>, a tablet app for chemotherapy nurses, is about to launch.',
          },
          {
            kind: "p",
            html: 'They look like one family because they share <a href="/works/interlock">Interlock</a>, the design system.',
          },
        ],
      },
      {
        heading: "One screen, before and after",
        blocks: [
          {
            kind: "p",
            html: "The first image is the 2025 version of the doctor's dashboard, by another developer, from before I took over the screen. The next five are mine. They passed through Next.js, SvelteKit and React, and through three visual systems in five months: stone and bronze in June, almost no color in September, and Interlock in October.",
          },
        ],
      },
      {
        heading: "One contract",
        blocks: [
          {
            kind: "p",
            html: "The platform has one Protobuf contract, which I proposed in place of the planned REST and OpenAPI. <code>buf</code> generates typed clients from it for web, iOS and Android, and all three talk to the same Go edge. A field changes in one file and every client gets the new type.",
          },
          {
            kind: "p",
            html: "With another engineer, I led the move from a NestJS monolith to Go services.",
          },
        ],
      },
      {
        heading: "From 1.6 s to 8 ms",
        blocks: [
          {
            kind: "p",
            html: "That is the time to first byte of the slowest web asset, in a local benchmark. I moved Brotli compression from request time to build time and added immutable caching.",
          },
        ],
      },
    ],
  },
  {
    slug: "nodal",
    title: "Nodal",
    year: 2026,
    order: 2,
    line: "The doctor's day, patients, billing and career",
    place: "med4u",
    partOf: "m4labs",
    audience: "doctors",
    object: "nodal",
    role: "Design and code",
    stack: ["React", "TypeScript", "TanStack", "Swift", "Kotlin", "Go"],
    draft: true,
    sections: [
      {
        blocks: [
          {
            kind: "p",
            html: "Nodal is where a doctor starts the day. It runs on the web, and as native apps for iOS and Android. Every name and number here is fictional.",
          },
        ],
      },
      {
        heading: "The day is an arc",
        blocks: [
          {
            kind: "p",
            html: "The next patient sits in the middle, with the time left until the visit. The hours run around it, and each visit is a cluster of dots as long as the visit itself.",
          },
        ],
      },
      {
        heading: "Billing and career",
        blocks: [
          {
            kind: "p",
            html: "Billing shows where the month came from, and compares it with the year. The career page draws each level as a step, and says how many points are missing for the next one.",
          },
        ],
      },
      {
        heading: "Two apps, no shared code",
        blocks: [
          {
            kind: "p",
            html: "The first app shared its code between iOS and Android, and the same rule lived in two places. I moved the rules to the server, rewrote iOS in Swift and wrote Android in Kotlin. What is left on the phone is thin, and the Protobuf contract generates both clients.",
          },
        ],
      },
      {
        heading: "A summary that shows its sources",
        blocks: [
          {
            kind: "p",
            html: "The AI patient summary checks every quoted source against the original clinical note, and drops any quote the server can't find.",
          },
        ],
      },
    ],
  },
  {
    slug: "consultation",
    title: "Consultation",
    year: 2026,
    order: 3,
    line: "It listens, fills in the record, and asks when in doubt",
    place: "med4u",
    partOf: "m4labs",
    audience: "doctors, during the visit",
    object: "consultation",
    role: "Design and code",
    stack: ["React", "TypeScript", "Go", "Gemini", "Google Speech-to-Text"],
    draft: true,
    sections: [
      {
        blocks: [
          {
            kind: "p",
            html: "The screen a doctor uses during a visit, in person or by video. It ends with everything written to the patient's record. The patient here is fictional.",
          },
        ],
      },
      {
        heading: "Speech fills in little, on purpose",
        blocks: [
          {
            kind: "p",
            html: "Allergies and family history go in on their own only when confidence is high and the doctor hasn't touched the field. Weight, the return date and the text of the note stay as suggestions.",
          },
        ],
      },
      {
        heading: "A contradiction becomes a question",
        blocks: [
          {
            kind: "p",
            html: "The record says the patient has no allergies. The patient says a drug once left marks on the skin. The system doesn't choose. It shows both and asks.",
          },
        ],
      },
      {
        heading: 'Empty is not "no"',
        blocks: [
          {
            kind: "p",
            html: 'The screen separates "the patient denies it" from "nobody asked".',
          },
        ],
      },
      {
        heading: "An error you can see",
        blocks: [
          {
            kind: "p",
            html: "The first version put each visit in a queue, and the queue could hide a failure. I replaced it with a single write that answers on the spot.",
          },
        ],
      },
    ],
  },
  {
    slug: "salina",
    title: "Salina",
    year: 2026,
    order: 4,
    line: "The infusion room on a tablet, and a check before every bag",
    place: "med4u",
    partOf: "m4labs",
    audience: "chemotherapy nurses",
    object: "salina",
    role: "Design and code",
    stack: ["Kotlin", "Jetpack Compose", "Go", "gRPC"],
    draft: true,
    sections: [
      {
        blocks: [
          {
            kind: "p",
            html: "Salina is an Android tablet app for the room where chemotherapy is given. It is about to launch. The patients here are fictional, and every dose reads 100 mg so it can't pass for a prescription. Another engineer wrote the first version of the service it reads from.",
          },
        ],
      },
      {
        heading: "The room as a floor plan",
        blocks: [
          {
            kind: "p",
            html: "Every box, chair and bed has its place on the screen, with who is in it and how long is left. A patient appears once. My first drawing had one card per appointment, and real data showed the same person in two places.",
          },
        ],
      },
      {
        heading: "The wrong bag stops here",
        blocks: [
          {
            kind: "p",
            html: "The nurse checks the wristband and the bag together, one bag at a time. If the bag belongs to someone else, the tablet marks it and says why. The server checks the patient and the sequence again.",
          },
        ],
      },
      {
        heading: "The day on a ruler",
        blocks: [
          {
            kind: "p",
            html: "The patient's day runs from arrival to the expected end, with a lane for each dose.",
          },
        ],
      },
      {
        heading: "It never guesses an order",
        blocks: [
          {
            kind: "p",
            html: "When the hospital system doesn't say which drug comes first, Salina doesn't number them. On a chemotherapy sheet, a made-up number would be read as an instruction.",
          },
        ],
      },
    ],
  },
  {
    slug: "tino",
    title: "Tino",
    year: 2026,
    order: 5,
    line: "Eleven areas of the back office on one wheel",
    place: "med4u",
    partOf: "m4labs",
    audience: "the back office",
    object: "tino",
    role: "Design and code",
    stack: ["React", "TypeScript", "Go"],
    draft: true,
    sections: [
      {
        blocks: [
          {
            kind: "p",
            html: "Tino gathers the back office of the clinics: finance, claims, purchasing, supplies, phones, the archive, nursing, notices, careers, partners and HR.",
          },
        ],
      },
      {
        heading: "Every petal is a door",
        blocks: [
          {
            kind: "p",
            html: "Point at an area and its petal lights up. The icons are drawn as stained glass, with black lead between the pieces.",
          },
        ],
      },
    ],
  },
  {
    slug: "control-room",
    title: "Control room",
    year: 2026,
    order: 6,
    line: "What is up, what is down and who is signing in",
    place: "med4u",
    partOf: "m4labs",
    audience: "IT",
    object: "control-room",
    role: "Design and code",
    stack: ["React", "TypeScript", "Go", "Google Cloud"],
    draft: true,
    sections: [
      {
        blocks: [
          {
            kind: "p",
            html: "The part of M4Labs where the IT team watches the platform run. The map is a circuit board, with a chip for each service. Names and numbers here are fictional. The first health probe was a colleague's work.",
          },
        ],
      },
      {
        heading: "The watcher stays up",
        blocks: [
          {
            kind: "p",
            html: "When something it watches stops, the control room keeps answering and says what stopped. If it went down too, the screen would be empty at the worst moment.",
          },
        ],
      },
      {
        heading: "Who is signing in",
        blocks: [
          {
            kind: "p",
            html: "The access panel is made to live on a TV and refresh on its own. Failed sign-ins get one line each, with the reason.",
          },
        ],
      },
    ],
  },
  {
    slug: "interlock",
    title: "Interlock",
    year: 2026,
    order: 7,
    line: "The design system under all of it",
    place: "med4u",
    partOf: "m4labs",
    audience: "the people who build it",
    object: "interlock",
    role: "Design and code",
    stack: ["React", "TypeScript", "Tailwind CSS", "Motion", "GSAP"],
    draft: true,
    sections: [
      {
        blocks: [
          {
            kind: "p",
            html: "Interlock is the third visual system I made for M4Labs in five months, and the one that stayed. The pieces fit into each other, and the name comes from that.",
          },
        ],
      },
      {
        heading: "No borders",
        blocks: [
          {
            kind: "p",
            html: "Nothing has a border, a divider or a shadow. Tone and space separate one piece from the next, and whatever opens grows from where you clicked.",
          },
        ],
      },
      {
        heading: "Color that means something",
        blocks: [
          {
            kind: "p",
            html: "The base is warm stone in the light theme and coal in the dark one. Color marks an area or a state, and nothing else.",
          },
        ],
      },
      {
        heading: "Icons that act out the verb",
        blocks: [
          {
            kind: "p",
            html: "Each icon is drawn by hand and has one gesture, tied to what it does. Nothing moves in a loop on its own.",
          },
        ],
      },
      {
        heading: "A light version for slow machines",
        blocks: [
          {
            kind: "p",
            html: "The system reads the frame rate, and a slow machine gets less.",
          },
        ],
      },
    ],
  },
  {
    slug: "rodoapp",
    title: "RodoApp",
    year: 2025,
    order: 8,
    line: "Invoice entry for a road trailer company",
    place: "rodoparana",
    object: "rodoapp",
    role: "Design and code, with another developer",
    stack: ["Next.js", "React", "TypeScript", "Go", "SQL Server", "TanStack Query"],
    draft: true,
    sections: [
      {
        blocks: [
          {
            kind: "p",
            html: "RodoApp is the internal web app I built at Rodoparaná: corporate signatures, tire dispatch tracking and invoice pre-entry, connected to the TOTVS Protheus ERP. The invoice form was mostly mine. Every name and number on the screen is fictional.",
          },
        ],
      },
      {
        heading: "One card unlocks the next",
        blocks: [
          {
            kind: "p",
            html: "You type the invoice key, and the app fetches the XML and finds the supplier. Then come the purchase order, the items, the payment terms and the cost split. Each card stays locked until the one before it is complete, and says what is missing.",
          },
        ],
      },
      {
        heading: "Two of four",
        blocks: [
          {
            kind: "p",
            html: "The supplier's items and the company's items have different codes. The form links each line of the XML to a line of the purchase order, and counts how many are done.",
          },
        ],
      },
    ],
  },
  {
    slug: "vetro",
    title: "Vetro",
    year: 2026,
    order: 9,
    line: "A launcher for my TV",
    place: "own",
    object: "iris",
    role: "Launcher design and code, on a fork",
    stack: ["C#", "EFL", "Tizen"],
    link: "https://github.com/rodniski/vetro",
    draft: true,
    sections: [
      {
        blocks: [
          {
            kind: "p",
            html: '<a href="https://github.com/andrearicci93/vetro" target="_blank" rel="noopener noreferrer">Vetro</a> is Andrea Ricci\'s launcher and manager for rooted Samsung Tizen TVs. <a href="https://github.com/rodniski/vetro" target="_blank" rel="noopener noreferrer">My fork</a> replaces the Home screen on my QN90D with a launcher I wrote in C# and EFL. Apps sit on three concentric arcs in the corner, and the background blurs live through the Wayland compositor\'s behind-blur call. HBO Max and Disney+ put video on a separate DRM plane where that blur breaks, so the launcher turns it off for those two.',
          },
        ],
      },
      {
        heading: "From 9 to 58 fps",
        blocks: [
          {
            kind: "p",
            html: "The first version opened at 9 fps. I moved the fullscreen tint to a plain GPU rectangle, removed the per-frame image resizes and stripped three background services. It now opens at about 58 fps.",
          },
        ],
      },
      {
        heading: "The TV as a painting",
        blocks: [
          {
            kind: "p",
            html: "A short press on Power switches the TV to a gallery mode: the backlight drops to 4 of 50, the render loop stops, and the screen shows paintings from The Met.",
          },
        ],
      },
    ],
  },
  {
    slug: "folio",
    title: "Fólio",
    year: 2026,
    order: 10,
    line: "A reading interface for my Kindle",
    place: "own",
    object: "folio",
    role: "Design and code",
    stack: ["Lua", "KOReader", "Kotlin", "Jetpack Compose"],
    draft: true,
    sections: [
      {
        blocks: [
          {
            kind: "p",
            html: "I wanted a Duolingo-style loop for hard technical reading, so I wrote one in Lua on top of KOReader for my Kindle Paperwhite.",
          },
        ],
      },
      {
        heading: "A track is a tower",
        blocks: [
          {
            kind: "p",
            html: "A study track renders as a tower. Each floor is a stage, a short check clears it, and a streak counter sits at the top. My AI track climbs toward François Fleuret's <em>The Little Book of Deep Learning</em>, with the math books in a side annex.",
          },
        ],
      },
      {
        heading: "Drawn for E-Ink",
        blocks: [
          {
            kind: "p",
            html: "Every screen is drawn for 300 PPI E-Ink in black and paper white: engraved SVG cards, stepped Art Deco frames, a 35-ray sun on the sleep screen. The four screens shown here are framebuffer captures from the device.",
          },
        ],
      },
      {
        heading: "No cable",
        blocks: [
          {
            kind: "p",
            html: "A Kotlin and Jetpack Compose Android app sends books to the Kindle over Wi-Fi from the system Share Sheet, so no cable is involved.",
          },
          {
            kind: "p",
            html: "The repository is private until I finish migrating my library.",
          },
        ],
      },
    ],
  },
  {
    slug: "anvil",
    title: "Anvil",
    year: 2026,
    order: 11,
    line: "One window for every build",
    place: "own",
    object: "anvil",
    role: "Design and code",
    stack: ["Swift", "SwiftUI", "Metal"],
    link: "https://github.com/rodniski/anvil",
    draft: true,
    sections: [
      {
        blocks: [
          {
            kind: "p",
            html: 'Every project has its own incantation. iOS wants <code>xcodebuild -scheme … -destination …</code>. Android wants <code>./gradlew assembleProdDebug</code>. A web service wants <code>bun run dev</code>. A container wants <code>docker compose up</code>. <a href="https://github.com/rodniski/anvil" target="_blank" rel="noopener noreferrer">Anvil</a> is the workbench that holds all of them, a SwiftUI app for macOS.',
          },
          {
            kind: "p",
            html: "You add a folder, and it detects whether the folder is an iOS, Android, Bun or Docker project and finds its schemes, flavors, scripts and services. Then each component gets a Build and a Run button, a live log, and a CPU and memory waveform.",
          },
        ],
      },
      {
        heading: "A blueprint, drawn line by line",
        blocks: [
          {
            kind: "p",
            html: "The interface is a cyanotype blueprint: dark blue paper, white line art, everything drawn on screen as if traced by a pen.",
          },
        ],
      },
      {
        heading: "Outside the App Store",
        blocks: [
          {
            kind: "p",
            html: "Anvil spawns <code>xcodebuild</code>, <code>gradlew</code>, <code>bun</code>, <code>docker</code> and <code>simctl</code> on your behalf, so the App Sandbox is intentionally disabled. This is why it is distributed as source and a local <code>.dmg</code> rather than through the Mac App Store.",
          },
        ],
      },
    ],
  },
];

export function workBySlug(slug: string): WorkEntry | undefined {
  return WORKS.find((w) => w.slug === slug);
}

export function topLevelWorksAt(place: PlaceId): readonly WorkEntry[] {
  return WORKS.filter((w) => w.place === place && !w.partOf);
}

export function partsOf(hubSlug: string): readonly WorkEntry[] {
  return WORKS.filter((w) => w.partOf === hubSlug);
}
