import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';

// A bridge URL must never start the normal autosave, legacy-link or live price flow.
const fragment = new URLSearchParams(location.hash.slice(1));
const comparison = ['2','track'].includes(fragment.get('ipp') ?? '');
const rolling = new URLSearchParams(location.search).get("page") === "rolling" && !fragment.has("ipp");
const reserved = rolling || ['ipp','rid','cohort','facts','batch','prices','periods'].some(key => fragment.has(key))
  || new URLSearchParams(location.search).get('ticker') === 'US3'
  || new URLSearchParams(location.search).has('ipp');
// Keep the research preview local even on machines with no access to web fonts.
if (!reserved) {
  const fonts = document.createElement('link');
  fonts.rel = 'stylesheet';
  fonts.href = 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Inter:wght@300;400;500;600;700&display=swap';
  document.head.append(fonts);
}
const Entry = rolling ? lazy(() => import("./industry/RollingPage")) : comparison
  ? lazy(() => import('./industry/BatchPreview'))
  : reserved
  ? lazy(() => import('./industry/IndustryPreview'))
  : lazy(() => import('./App').then(({ App }) => ({ default: App })));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Suspense fallback={<p role="status" className="p-6">正在打开估值工作台…</p>}>
      <Entry />
    </Suspense>
  </React.StrictMode>
);
