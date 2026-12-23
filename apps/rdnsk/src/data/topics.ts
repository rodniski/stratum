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
