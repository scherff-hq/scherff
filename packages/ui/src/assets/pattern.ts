export const pattern = {
  size: 300,
  viewBox: 240,
  stroke: '#a24dd8',
  strokeWidth: 1.5,
  opacity: 0.27,
  shapes: [
    'M20 30l14-6-4 14-3-5z',
    'M27 33l7-9',
    'M77 26a9 9 0 1 0 18 0a9 9 0 1 0 -18 0',
    'M82 26h8M86 22v8',
    'M140 22l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
    'M196 34c-8-8-18 2-8 11l8 7 8-7c10-9 0-19-8-11z',
    'M30 92c0-8 10-9 12-3 5-4 12 0 10 6h-20c-3-1-4-2-2-3z',
    'M92 84l10 10-10 10-10-10z',
    'M150 82h22v14h-22zM150 82l11 8 11-8',
    'M205 92a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
    'M200 106q8 8 16 0',
    'M18 160q6-12 12 0t12 0',
    'M69 156a7 7 0 1 0 14 0a7 7 0 1 0 -14 0',
    'M76 149v-4M76 167v-4M69 156h-4M87 156h-4',
    'M126 148h20v16h-20zM132 148v-4h8v4',
    'M186 150l8 18h-16z',
    'M212 160a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
    'M30 214l10-10 10 10M34 214v8h12v-8',
    'M92 204a10 10 0 1 0 0.1 0M88 218l-4 8',
    'M148 206l12 12M160 206l-12 12',
    'M188 214a8 8 0 1 0 16 0a8 8 0 1 0 -16 0',
    'M196 208v6l4 2',
  ],
  copies: [
    [1, 0, 0, 1, 0, 0],
    [0.970296, -0.241922, 0.241922, 0.970296, 33.849449, 37.309545],
    [0.751754, 0.273616, -0.273616, 0.751754, 22.279303, 18.194468],
  ],
} as const

export const patternSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 240 240" fill="none" stroke="#a24dd8" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.27">\n<defs><g id="a">\n<path d="M20 30l14-6-4 14-3-5z"/><path d="M27 33l7-9"/>\n<circle cx="86" cy="26" r="9"/><path d="M82 26h8M86 22v8"/>\n<path d="M140 22l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"/>\n<path d="M196 34c-8-8-18 2-8 11l8 7 8-7c10-9 0-19-8-11z"/>\n<path d="M30 92c0-8 10-9 12-3 5-4 12 0 10 6h-20c-3-1-4-2-2-3z"/>\n<path d="M92 84l10 10-10 10-10-10z"/>\n<path d="M150 82h22v14h-22zM150 82l11 8 11-8"/>\n<circle cx="208" cy="92" r="3"/><path d="M200 106q8 8 16 0"/>\n<path d="M18 160q6-12 12 0t12 0"/><circle cx="76" cy="156" r="7"/><path d="M76 149v-4M76 167v-4M69 156h-4M87 156h-4"/>\n<path d="M126 148h20v16h-20zM132 148v-4h8v4"/>\n<path d="M186 150l8 18h-16z"/><circle cx="214" cy="160" r="2"/>\n<path d="M30 214l10-10 10 10M34 214v8h12v-8"/>\n<path d="M92 204a10 10 0 1 0 0.1 0M88 218l-4 8"/>\n<path d="M148 206l12 12M160 206l-12 12"/><circle cx="196" cy="214" r="8"/><path d="M196 208v6l4 2"/>\n</g></defs>\n<use href="#a"/>\n<use href="#a" transform="translate(58 -2) rotate(-14 148 118)"/><use href="#a" transform="translate(-26 52) rotate(20 120 120) scale(.8)"/>\n</svg>'

export const patternUri = `data:image/svg+xml,${encodeURIComponent(patternSvg)}`
