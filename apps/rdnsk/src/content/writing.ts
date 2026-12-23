import type { WorkSection } from "./works";

export const TOPICS = ["ux-ui", "laws", "backend", "philosophy"] as const;
export type Topic = (typeof TOPICS)[number];

export const TOPIC_LABEL: Record<Topic, string> = {
  "ux-ui": "UX / UI",
  laws: "Laws",
  backend: "Backend",
  philosophy: "Philosophy",
};

export function isTopic(value: unknown): value is Topic {
  return typeof value === "string" && (TOPICS as readonly string[]).includes(value);
}

export interface EssayEntry {
  readonly slug: string;
  readonly title: string;
  readonly summary: string;
  readonly date: string;
  readonly topic: Topic;
  readonly demo?: "databases";
  readonly draft?: boolean;
  readonly sections: readonly WorkSection[];
}

export const WRITING: readonly EssayEntry[] = [
  {
    slug: "no-database",
    title: "Thirty-two databases, then none",
    summary: "How a clinical platform gave every piece of data to an owner that already existed.",
    date: "2026-12-22",
    topic: "backend",
    demo: "databases",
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
];

export function writingBySlug(slug: string): EssayEntry | undefined {
  return WRITING.find((w) => w.slug === slug);
}

export function writingIn(topic?: Topic): readonly EssayEntry[] {
  if (!topic) return WRITING;
  return WRITING.filter((w) => w.topic === topic);
}
