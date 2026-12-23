// De onde veio cada obra: a empresa, com o cargo e a época, ou por conta própria. A lista de Designs se divide por aqui,
// nesta ordem, e a página da obra repete o lugar na ficha.

export const PLACE_IDS = ["med4u", "rodoparana", "own"] as const;
export type PlaceId = (typeof PLACE_IDS)[number];

export const PLACES: Record<
  PlaceId,
  { readonly name: string; readonly note: string }
> = {
  med4u: { name: "Grupo Med4U", note: "Software Engineer, 2025 to now" },
  rodoparana: { name: "Rodoparaná", note: "Software Developer, 2023 to 2025" },
  own: { name: "On my own", note: "For things I use every day" },
};
