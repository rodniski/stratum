import "./exhibits.css";
import type { Scope, Signal } from "@stratum/core";
import type { WorkObjectId } from "../catalog/works";
import { AnvilPlate } from "./anvil-plate";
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

export type ExhibitFactory = (
  scope: Scope,
  chapter: Signal<number>,
) => HTMLElement;

export const EXHIBITS: Record<WorkObjectId, ExhibitFactory> = {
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
