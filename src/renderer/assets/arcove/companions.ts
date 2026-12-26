import type { NoobiPackId } from '../../../shared/contracts';

// Persisted pack IDs are compatibility keys. All geometry is in the sprite's 252 × 336 space.
const companions = {
  classic: ['tide', '#5d58ed', '#8affdf', 'M126 98V53 M98 53h56'],
  mosslight: ['seed', '#11877d', '#a8f679', 'M126 97Q58 93 73 44Q132 48 126 97Q179 92 174 35Q120 45 126 97'],
  starforge: ['beam', '#286ec8', '#76ecff', 'M72 113L51 60Q78 54 99 97 M180 113L201 60Q174 54 153 97'],
  twilight: ['luna', '#9851ce', '#ffd3ff', 'M149 89Q76 100 104 28Q105 72 157 60Z'],
  hellokitty: ['pip', '#e25a78', '#ffdf86', 'M111 91C8 -21 165 4 130 86C138 5 244 56 147 99Z'],
} as const;

export const companionName = (pack: NoobiPackId) => companions[pack][0];

const props: Record<string, string> = {
  work: '<rect x="64" y="222" width="130" height="63" rx="12" fill="#504bba"/><path d="M82 241h32m-32 18h64" stroke="#afaaff"/>',
  type: '<path d="M55 222h144l-12 65H67Z" fill="#635eeb"/><path d="m108 243-12 10 12 10m32-20 12 10-12 10" stroke="white"/>',
  carry: '<path d="M68 211h116v76H68Z" fill="#ffc271"/><path d="M127 215v68" stroke="white"/>',
  paint: '<path d="m167 264 55-93" stroke="#8956bb" stroke-width="16"/><path d="m206 188q-17-29 31-51 12 57-31 51" fill="#ff7993"/>',
  play: '<rect x="58" y="225" width="139" height="54" rx="24" fill="#323663"/><path d="M98 239v26m-13-13h26" stroke="white"/><circle cx="162" cy="252" r="11" fill="#7affdf"/>',
  repair: '<path d="m165 265 48-80m-3-36q-41 46 23 26" stroke="#596998" stroke-width="19"/>',
  coffee: '<path d="M93 218h73v54H93Z" fill="#ffad68"/><circle cx="177" cy="245" r="15" fill="none"/><path d="M110 201q-6-8 0-17m22 17q-6-8 0-17" stroke="white"/>',
  inspect: '<circle cx="177" cy="176" r="39" fill="#89e1ff" fill-opacity=".5"/><path d="m204 206 31 38" stroke-width="17"/>',
  sweep: '<path d="m150 217 57 80" stroke-width="14"/><path d="M187 277l-14 34h70l-33-40Z" fill="#ffd674"/>',
  celebrate: '<path d="m25 93-11-27m196 18 21-21m-42-10 5-26M50 47 38 30" stroke="#ffbd4f" stroke-width="13"/>',
};

export function companionSvg(pack: NoobiPackId, frame: string, suffix = ''): string {
  const [name, color, light, crown] = companions[pack];
  const [pose] = frame.split('-');
  const alternate = frame.endsWith('-b');
  const lift = pose === 'celebrate' ? (alternate ? -9 : -28) : alternate ? -5 : 0;
  const step = pose === 'walk' ? (frame.startsWith('walk-a') ? 14 : -14) : 0;
  const arm = pose === 'celebrate' || pose === 'stretch' ? 160 : alternate ? 242 : 265;
  const rest = pose === 'sleep';
  const wink = rest || (pose === 'idle' && alternate);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 252 336" width="252" height="336">
    <title>${name} · ${frame}</title>
    <defs>
      <linearGradient id="shell${suffix}" x2=".25" y2="1"><stop stop-color="white"/><stop offset=".7" stop-color="#f3f5ff"/><stop offset="1" stop-color="#b6c6f2"/></linearGradient>
      <linearGradient id="face${suffix}" x2=".2" y2="1"><stop stop-color="#3e437d"/><stop offset="1" stop-color="#131939"/></linearGradient>
    </defs>
    <g stroke="#282e61" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" fill="url(#shell${suffix})"
       transform="translate(0 ${lift}) ${rest ? 'translate(0 70) scale(1 .78)' : ''}">
      <path d="M74 238Q32 251 20 ${arm}M178 238Q220 250 232 ${arm}" fill="none" stroke-width="24" stroke="${color}"/>
      <ellipse cx="20" cy="${arm}" rx="15" ry="19"/><ellipse cx="232" cy="${arm}" rx="15" ry="19"/>
      <ellipse cx="87" cy="${300 - step}" rx="29" ry="19" fill="${color}"/>
      <ellipse cx="165" cy="${300 + step}" rx="29" ry="19" fill="${color}"/>
      <rect x="59" y="182" width="134" height="112" rx="53"/>
      <rect x="88" y="240" width="76" height="26" rx="13" stroke="none" fill="${color}"/>
      <circle cx="108" cy="253" r="7" fill="${light}" stroke="none"/>
      <g transform="rotate(${rest ? -12 : alternate ? 3 : -2} 126 200)">
        <path d="${crown}" fill="${light}" stroke-width="10"/>
        ${pack === 'classic' ? `<ellipse cx="126" cy="56" rx="49" ry="14" fill="${light}" transform="rotate(-14 126 56)"/>` : ''}
        <rect x="8" y="127" width="236" height="63" rx="24" fill="${color}"/>
        <rect x="23" y="78" width="206" height="148" rx="66"/>
        <rect x="42" y="112" width="168" height="98" rx="46" fill="url(#face${suffix})" stroke="none"/>
        <path d="M70 102q21-15 54-13" stroke="white" fill="none" stroke-width="10"/>
        <path d="M71 184h9m93 0h9" stroke="#f28eae"/>
        ${wink ? `<path d="M80 165h23m46 0h23" stroke="${light}"/>`
          : pose === 'celebrate' ? `<path d="m78 167 14-15 14 15m40 0 14-15 14 15" fill="none" stroke="${light}"/>`
          : `<path d="M93 150v18m66-18v18" stroke-width="17" stroke="${light}"/>`}
        <path d="M117 175q9 10 18 0" stroke="${light}" stroke-width="5" fill="none"/>
      </g>
      <g transform="translate(0 ${alternate ? -6 : 0})">${props[pose] ?? ''}</g>
    </g>
  </svg>`;
}

export function companionFrame(pack: NoobiPackId, frame: string): string {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(companionSvg(pack, frame));
}
