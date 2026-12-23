import { createRoot } from 'react-dom/client';
import { context } from '@devvit/web/client';
import { LastTen } from '@last-ten/LastTen.js';
import { redditHost } from './reddit-host.js';
import './game.css';

// Printed on the result's picture (build/vite-picture.ts puts it there). Subreddit names are letters, digits and "_".
const name = context?.subredditName ?? '';
globalThis.lastTenWhere = /^\w+$/.test(name) ? `r/${name}` : 'UpNDown Daily on Reddit';

createRoot(document.getElementById('root')!).render(<LastTen host={redditHost()} />);
