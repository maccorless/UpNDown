import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LAST_TEN_DOWN, LAST_TEN_INK, LAST_TEN_UP } from '@upndown/shared-types';
import { pixels } from './art.js';

// The app's icon, 1024 square: npm run icon. Made by hand when the look changes; the PNG is kept in assets/.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="512" height="1024" fill="${LAST_TEN_UP}"/><rect x="512" width="512" height="1024" fill="${LAST_TEN_DOWN}"/>
<path transform="translate(136 512) scale(3.1)" d="M0-26 L25 3 H10 V26 H-10 V3 H-25 Z" fill="#fff"/><path transform="translate(888 512) scale(3.1) rotate(180)" d="M0-26 L25 3 H10 V26 H-10 V3 H-25 Z" fill="#fff"/>
<rect x="272" y="222" width="480" height="580" rx="64" fill="#fff"/><text x="512" y="626" font-family="Outfit" font-size="330" font-weight="800" fill="${LAST_TEN_INK}" text-anchor="middle">10</text></svg>`;
writeFileSync(fileURLToPath(new URL('../assets/icon.png', import.meta.url)), pixels(svg).png());
