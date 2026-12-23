export type WorkObjectId =
  | "m4labs"
  | "databases"
  | "rodoapp"
  | "iris"
  | "folio"
  | "anvil";

export type WorkGroup = "work" | "home";

export type WorkBlock =
  | { readonly kind: "p"; readonly html: string }
  | { readonly kind: "ul"; readonly items: readonly string[] };

export interface WorkSection {
  readonly heading?: string;
  readonly blocks: readonly WorkBlock[];
}

export interface WorkEntry {
  readonly slug: string;
  readonly title: string;
  readonly year: number;
  readonly order: number;
  readonly line: string;
  readonly group: WorkGroup;
  readonly object: WorkObjectId;
  readonly role: string;
  readonly stack: readonly string[];
  readonly link?: string;
  readonly draft?: boolean;
  readonly sections: readonly WorkSection[];
}

export const WORKS: readonly WorkEntry[] = [
  {
    slug: "m4labs",
    title: "M4Labs",
    year: 2025,
    order: 1,
    line: "The web app of an oncology clinic network",
    group: "work",
    object: "m4labs",
    role: "Design and code, on a small team",
    stack: ["Go", "TypeScript", "React", "TanStack", "Protobuf", "Kotlin", "Swift"],
    draft: true,
    sections: [
      {
        blocks: [
          {
            kind: "p",
            html: "I'm a software engineer at <strong>Grupo Med4U</strong>, which runs oncology clinics in Brazil. I design and build M4Labs, the web app that doctors and clinic staff open every day, in React with TanStack Start, Router and Query. The dashboard shown here is one screen of it. Every name and number in it is fictional.",
          },
          {
            kind: "p",
            html: "I also built the native iOS and Android apps for doctors, and Salina, a tablet app for chemotherapy nurses in the infusion room, in Kotlin and Jetpack Compose. Salina is about to launch.",
          },
        ],
      },
      {
        heading: "One screen, before and after",
        blocks: [
          {
            kind: "p",
            html: "The first image is the 2025 version, by another developer, from before I took over the screen. The next five are mine. They passed through Next.js, SvelteKit and React, and through three visual systems in five months: stone and bronze in June, almost no color in September, and Interlock in October.",
          },
        ],
      },
      {
        heading: "Interlock",
        blocks: [
          {
            kind: "p",
            html: "Nothing has a border, a divider or a shadow. Tone and space separate one piece from the next, and whatever opens grows from where you clicked. A slow machine gets a light version, chosen by its frame rate.",
          },
        ],
      },
      {
        heading: "Tino, the back office",
        blocks: [
          {
            kind: "p",
            html: "Eleven areas of the clinics' back office sit on one wheel, from finance to nursing.",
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
        heading: "A summary that shows its sources",
        blocks: [
          {
            kind: "p",
            html: "The AI patient summary checks every quoted source against the original clinical note, and drops any quote the server can't find.",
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
    slug: "no-database",
    title: "No database",
    year: 2026,
    order: 2,
    line: "From 32 databases to none",
    group: "work",
    object: "databases",
    role: "Migration design and code",
    stack: ["Go", "gRPC", "PostgreSQL", "Oracle", "Google Cloud", "Terraform"],
    draft: true,
    sections: [
      {
        blocks: [
          {
            kind: "p",
            html: "The clinical platform at Grupo Med4U had 32 Postgres databases across three environments. Every service was born with its own, and some databases outlived their service. Inside them were copies, logs, empty tables and state that lived for minutes.",
          },
          {
            kind: "p",
            html: 'One queue was hiding a failure. The screen said "pending" and nothing was being written.',
          },
        ],
      },
      {
        heading: "Every piece of data already had an owner",
        blocks: [
          {
            kind: "p",
            html: "I gave each kind of data to something that already existed. The hospital system took sign-in, careers and clinical decisions. The rest went to Google Cloud, to the browser or to a managed service.",
          },
          {
            kind: "p",
            html: "I went to four before going to zero: first put everything in one place, then decide where each part belongs.",
          },
        ],
      },
      {
        heading: "An error now beats a queue later",
        blocks: [
          {
            kind: "p",
            html: "If the hospital system is down, the doctor finds out on the spot and tries again. The price is that we depend more on that system.",
          },
        ],
      },
      {
        heading: "Finished work I threw away",
        blocks: [
          {
            kind: "p",
            html: "A control table and a ported notification service were ready, and I dropped both before they went live. They brought back the weight I was trying to remove. Some of the databases I deleted were my own.",
          },
        ],
      },
      {
        heading: "What changed",
        blocks: [
          {
            kind: "ul",
            items: [
              "32 databases to 4 between September 23 and 30, and none by October 8, 2026.",
              "Average production connections went from 19 to 4 in the first week.",
              "About 40,000 fewer reads a day, from queues that were almost always empty.",
            ],
          },
          {
            kind: "p",
            html: "In December a colleague created a service with its own database, for data that had no other owner.",
          },
        ],
      },
    ],
  },
  {
    slug: "rodoapp",
    title: "RodoApp",
    year: 2025,
    order: 3,
    line: "Invoice entry for a road trailer company",
    group: "work",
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
    order: 4,
    line: "A launcher for my TV",
    group: "home",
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
    order: 5,
    line: "A reading interface for my Kindle",
    group: "home",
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
    order: 6,
    line: "One window for every build",
    group: "home",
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
