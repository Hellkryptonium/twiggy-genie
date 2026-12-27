import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createRouter } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';
import { pendingInvite } from './features/group/group';
import './styles.css';

// A fragment stays out of HTTP logs. Keep it in this tab through sign-in and onboarding.
if (location.hash.startsWith('#join=')) {
  sessionStorage.setItem(pendingInvite, location.hash.slice(6, 50));
  history.replaceState(history.state, '', location.pathname);
}
window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#join=')) location.reload();
});

const router = createRouter({ routeTree });
const queries = new QueryClient();

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}>
    <RouterProvider router={router} />
  </QueryClientProvider>,
);
