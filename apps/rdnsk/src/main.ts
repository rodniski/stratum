import "./base/styles/tokens.css";
import "./base/styles/reset.css";
import { mount, Scope } from "@stratum/core";
import App from "./shell/app.smx";

const root = document.getElementById("root");
if (!root) {
  throw new Error("[rdnsk] Missing #root mount element");
}

const appScope = new Scope("rdnsk-root");
mount(root, (scope) => App(scope), appScope);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    appScope.dispose();
  });
}
