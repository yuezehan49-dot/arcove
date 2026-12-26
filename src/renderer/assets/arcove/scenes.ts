import type { NoobiPackId } from '../../../shared/contracts';
import studio from './studio.svg?raw';
import { companionSvg } from './companions';

// Keep all eight stations aligned with the existing movement graph.
const palettes = {
  classic: ['beacon', '#696ce2', '#a8caff', '#c0ccf8', '#5248b8'],
  mosslight: ['hills', '#158c9d', '#89e7cd', '#b1dfd5', '#147a83'],
  starforge: ['planet', '#142355', '#4564a9', '#97b6ec', '#324da7'],
  twilight: ['moon', '#513980', '#bb8ded', '#dfc4fc', '#703996'],
  hellokitty: ['rainbow', '#ed83ae', '#ffceb0', '#ffd6db', '#b34e7b'],
  collaboration: ['crystal', '#3564d6', '#70dfec', '#afdef3', '#2c62b7'],
} as const;

function location(id: keyof typeof palettes): string {
  const [vista, zenith, horizon, deck, rim] = palettes[id];
  const art = studio.replace('#vista', '#' + vista)
    .replaceAll('#696ce2', zenith).replaceAll('#a8caff', horizon)
    .replaceAll('#c0ccf8', deck).replaceAll('#5248b8', rim);
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(art);
}

export const studios = {
  classic: location('classic'),
  mosslight: location('mosslight'),
  starforge: location('starforge'),
  twilight: location('twilight'),
  hellokitty: location('hellokitty'),
  collaboration: location('collaboration'),
};

const passengers: NoobiPackId[] = ['mosslight', 'classic', 'starforge', 'twilight'];
const crew = passengers.map((pack, index) => {
  const sprite = companionSvg(pack, index === 1 ? 'celebrate-a' : 'idle-a', String(index));
  return `<g transform="translate(${260 + 275 * index} 265)">${sprite}</g>`;
}).join('');

const cruise = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" width="1600" height="1000">
  <title>Arcove · Orbit Express</title>
  <style>
    @media (prefers-reduced-motion: no-preference) {
      #ship { animation: glide 5s ease-in-out infinite alternate; }
      #stars { animation: drift 14s linear infinite; }
    }
    @keyframes glide { from {transform:translateY(-23px)} to {transform:translateY(24px)} }
    @keyframes drift { to {transform:translateX(-400px)} }
  </style>
  <defs>
    <linearGradient id="night" x2=".3" y2="1"><stop stop-color="#181a52"/><stop offset="1" stop-color="#815de2"/></linearGradient>
    <linearGradient id="wave" x2="0" y2="1"><stop stop-color="#aff9f0"/><stop offset="1" stop-color="#5957c5"/></linearGradient>
    <pattern id="sky" width="400" height="270" patternUnits="userSpaceOnUse">
      <g fill="white"><circle cx="55" cy="45" r="3"/><circle cx="276" cy="211" r="4"/>
      <circle cx="130" cy="181" r="3"/><path d="m310 88 6 12 9 5-9 5-6 12-6-12-9-5 9-5Z"/></g>
    </pattern>
  </defs>
  <rect width="1600" height="1000" fill="url(#night)"/>
  <rect id="stars" width="2000" height="1000" fill="url(#sky)"/>
  <circle cx="201" cy="171" r="100" fill="#ffa9a2"/>
  <ellipse cx="201" cy="171" rx="176" ry="28" fill="none" stroke="#fff0ba" stroke-width="9" transform="rotate(-22 201 171)"/>
  <ellipse cx="1002" cy="1193" rx="1134" ry="340" fill="url(#wave)"/>
  <g id="ship">
    <ellipse cx="800" cy="567" rx="638" ry="212" fill="#b4dcff" opacity=".24"/>
    ${crew}
    <path d="M144 530Q800 685 1456 530Q1248 812 800 802T144 530" fill="url(#wave)"/>
    <ellipse cx="800" cy="559" rx="659" ry="94" fill="none" stroke="#94ffde" stroke-width="24"/>
    <path d="M582 717h440" stroke="white" stroke-width="23" stroke-linecap="round"/>
  </g>
</svg>`;

export const cruiseScene = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(cruise);
