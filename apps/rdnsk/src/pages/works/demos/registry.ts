import "./demos.css";
import type { Scope, Signal } from "@stratum/core";
import type { WorkObjectId } from "../../../data/works";
import { AnvilPlate } from "./anvil-plate";
import { FolioDemo } from "./folio-kindle";
import { IrisDemo } from "./vetro-tv/vetro-tv";
import {
  ConsultationMonitor,
  ControlRoomMonitor,
  InterlockBoard,
  M4LabsMonitor,
  NodalMonitor,
  RodoAppMonitor,
  SalinaTablet,
  TinoMonitor,
} from "./work-screens";

export type WorkDemoFactory = (
  scope: Scope,
  chapter: Signal<number>,
) => HTMLElement;

export const WORK_DEMOS: Record<WorkObjectId, WorkDemoFactory> = {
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
