import "@rdnsk/ui/styles/tokens.css";
import "@rdnsk/ui/styles/global.css";
import "./lab.css";
import { mount, Scope } from "@stratum/core";
import App from "./app.smx";
import type { LabStrategy } from "./types";

/** Mounts the whole RDNSK interface with the copy's renderer. */
export function mountLab(strategy: LabStrategy): Scope {
  const root = document.getElementById("root");
  if (!root) throw new Error("[cpu-lab] #root not found");
  document.title = `RDNSK · ${strategy.name}`;
  const scope = new Scope("cpu-lab");
  mount(root, (s) => App(s, { strategy }), scope);
  return scope;
}
