export type RouteSection = "works" | "writing" | "meditations";

export interface HallStop {
  readonly index: number;
  readonly path: string;
  readonly numeral: string;
  readonly name: string;
  readonly section?: RouteSection;
}

export const HALL_STOPS: readonly HallStop[] = [
  { index: 0, path: "/", numeral: "0", name: "RDNSK" },
  { index: 1, path: "/works", numeral: "I", name: "Designs", section: "works" },
  { index: 2, path: "/writing", numeral: "II", name: "Writing", section: "writing" },
  { index: 3, path: "/meditations", numeral: "III", name: "Meditations", section: "meditations" },
];

export function stopIndexForPath(pathname: string): number {
  if (pathname.startsWith("/works")) return 1;
  if (pathname.startsWith("/writing")) return 2;
  if (pathname.startsWith("/meditations")) return 3;
  return 0;
}

export function sectionForPath(pathname: string): RouteSection | null {
  if (pathname.startsWith("/works")) return "works";
  if (pathname.startsWith("/writing")) return "writing";
  if (pathname.startsWith("/meditations")) return "meditations";
  return null;
}
