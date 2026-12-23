import { mountLab } from "@stratum/cpu-lab";
import { strategy } from "./renderer";

const scope = mountLab(strategy);
import.meta.hot?.dispose(() => scope.dispose());
