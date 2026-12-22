import "./styles.css";
import { mount, Scope } from "@stratum/core";
import App from "./app.rdnk";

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
