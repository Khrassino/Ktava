import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import { installGlobalErrorHandlers } from './core/diagnostics';
import {
  refreshPwaRegistrationSnapshot,
  setPwaRuntimeStatus,
  setPwaUpdateHandler,
} from './core/pwaStatus';
import './index.css';

installGlobalErrorHandlers();

if ('serviceWorker' in navigator) {
  const updateSW = registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      setPwaRuntimeStatus({
        registered: Boolean(registration),
        scope: registration?.scope ?? null,
        offlineReady: Boolean(registration?.active),
      });
    },
    onOfflineReady() {
      setPwaRuntimeStatus({ registered: true, offlineReady: true });
    },
    onNeedRefresh() {
      // registerType: 'prompt' — nunca recarrega automaticamente durante a leitura
      setPwaRuntimeStatus({ needRefresh: true });
    },
  });
  setPwaUpdateHandler(updateSW);
  void refreshPwaRegistrationSnapshot();
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary scope="root">
    <App />
  </ErrorBoundary>,
);
