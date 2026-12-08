import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import PreviewAuth from './preview/PreviewAuth';
import LiveWorkspace from './catalog/LiveWorkspace';
import ToastHost from './catalog/ToastHost';
import './styles.css';

const query = new URLSearchParams(window.location.search);
const mode = query.get('mode') ?? query.get('mode?');
const live = !['preview', 'presentation'].includes(mode ?? '');
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {live ? <LiveWorkspace /> : <PreviewAuth />}
    <ToastHost />
  </StrictMode>,
);
