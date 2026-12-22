declare module "*.rdnk" {
  import type { Scope } from "@stratum/core";
  const component: (scope: Scope, props?: Record<string, unknown>) => Node | Node[];
  export default component;
}

declare module "*.wgsl" {
  const shader: string;
  export default shader;
}
