import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './styles.css';
import { App } from './App';
import { Popout } from './ui/Popout';

// A pop-out phone window is the same page, told which phone it shows.
const popout = (window as unknown as { __KOPRU_POPOUT__?: string }).__KOPRU_POPOUT__;

createRoot(document.getElementById('root')!).render(popout ? <Popout serial={popout} /> : <App />);
