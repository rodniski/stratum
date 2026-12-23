import "@fontsource-variable/archivo/wdth.css";
import "@fontsource-variable/martian-mono/index.css";
import "./site.css";
import { mount, Scope } from "@stratum/core";
import App from "./app.smx";

const root = document.getElementById("root");
if (!root) throw new Error("[site] Missing #root");

const site = new Scope("site");
mount(root, (scope) => App(scope), site);

if (import.meta.hot) import.meta.hot.dispose(() => site.dispose());
