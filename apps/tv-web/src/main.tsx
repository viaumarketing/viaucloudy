import './polyfills';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/plus-jakarta-sans/wght.css';
import '@viaucloudy/design-tokens/theme.css';
import './styles/base.css';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { remote } from './lib/remote';
import { registerTizenKeys } from './platform/runtime';
import { initSpatialNavigation } from './platform/spatial';

registerTizenKeys();
initSpatialNavigation({ debug: new URLSearchParams(window.location.search).has('focusDebug') });
remote.listen(window);

const container = document.getElementById('root');
if (container) {
  container.textContent = '';
  createRoot(container).render(<App />);
}
