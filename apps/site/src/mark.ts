// A Discordância: camadas novas e retas sobre uma base antiga e inclinada, no corte redondo do testemunho.
// `.tilt` e `.cap` existem pra animação de entrada: a base inclina, e só então as camadas retas assentam.
let uid = 0;

export function createMark(className = ""): HTMLElement {
  const id = `mark-${uid++}`;
  const node = document.createElement("span");
  node.className = `mark ${className}`.trim();
  node.setAttribute("aria-hidden", "true");
  node.innerHTML = `<svg viewBox="0 0 48 48" fill="currentColor">
    <clipPath id="${id}a"><circle cx="24" cy="24" r="22"/></clipPath>
    <clipPath id="${id}b"><path d="M0 25.5H48V48H0Z"/></clipPath>
    <g clip-path="url(#${id}a)">
      <path class="cap" d="M0 2H48V11.5H0ZM0 14.5H48V22.5H0Z"/>
      <g clip-path="url(#${id}b)"><g class="tilt"><g transform="rotate(-38 24 24)">
        <path d="M-20 10.5H70V18.5H-20ZM-20 22H70V30H-20ZM-20 33.5H70V41.5H-20ZM-20 45H70V60H-20Z"/>
      </g></g></g>
    </g></svg>`;
  return node;
}
