import "./works.css";
import { el, type Scope, type Signal } from "@stratum/core";
import type { WorkObjectId } from "../content/works";
import { FolioDemo } from "./folio";
import { IrisDemo } from "./iris/iris";
import {
  ConsultationMonitor,
  ControlRoomMonitor,
  InterlockBoard,
  M4LabsMonitor,
  NodalMonitor,
  RodoAppMonitor,
  SalinaTablet,
  TinoMonitor,
} from "./screens";

// Cada obra na forma dela: a TV, o Kindle, a prancha, os monitores e o tablet. Nenhuma sabe em que página está; todas
// recebem o trecho do texto que a pessoa está lendo (`chapter`: 0 na abertura e na lista, depois um por subtítulo)
// e cabem num contêiner de tamanho (`cqw`, `cqh`).

export type WorkObjectFactory = (
  scope: Scope,
  chapter: Signal<number>,
) => HTMLElement;

// A prancha da bigorna, uma folha de cianotipia. Quando o texto fala do traço, ela chega perto da gravura.
export function AnvilPlate(
  scope: Scope,
  chapter: Signal<number>,
): HTMLElement {
  return el(
    scope,
    "div",
    { class: "work-anvil" },
    el(scope, "img", {
      src: "/works/anvil/plate.jpg",
      alt: "Anvil's first plate: an engraving of an anvil in white lines on blueprint paper",
      width: 1088,
      height: 1312,
      class: "work-anvil-img",
      style: {
        transform: () => `scale(${chapter() === 1 ? 1.9 : 1})`,
      },
    }),
  );
}

export const WORK_OBJECTS: Record<WorkObjectId, WorkObjectFactory> = {
  iris: IrisDemo,
  folio: FolioDemo,
  anvil: AnvilPlate,
  m4labs: M4LabsMonitor,
  nodal: NodalMonitor,
  consultation: ConsultationMonitor,
  salina: SalinaTablet,
  tino: TinoMonitor,
  "control-room": ControlRoomMonitor,
  interlock: InterlockBoard,
  rodoapp: RodoAppMonitor,
};
