import { useEffect } from 'react';
import { go, useApp, useRoute } from './app/hooks';
import { allowedRoutes, homeRoute } from './ui/parts';
import { Brief } from './ui/screens/Brief';
import { Inbox } from './ui/screens/Inbox';
import { ItemForm } from './ui/screens/ItemForm';
import { LogDay } from './ui/screens/LogDay';
import { Logs } from './ui/screens/Logs';
import { MeScreen } from './ui/screens/MeScreen';
import { Photo } from './ui/screens/Photo';
import { Sent } from './ui/screens/Sent';
import { SignIn } from './ui/screens/SignIn';
import { Today } from './ui/screens/Today';

export function App() {
  const app = useApp();
  const route = useRoute();
  const role = app.me?.role ?? 'tech';
  const ok = allowedRoutes(role).includes(route);

  useEffect(() => {
    if (app.me && !ok) go(homeRoute(role));
  }, [app.me, ok, role]);

  if (!app.ready) return null;
  if (!app.me) return <SignIn />;
  if (!ok) return null;
  switch (route) {
    case 'today':
      return <Today />;
    case 'log':
      return <LogDay />;
    case 'photo':
      return <Photo />;
    case 'need':
      return <ItemForm mode="need" key="need" />;
    case 'office':
      return <ItemForm mode="office" key="office" />;
    case 'sent':
      return <Sent />;
    case 'me':
      return <MeScreen />;
    case 'inbox':
      return <Inbox />;
    case 'logs':
      return <Logs />;
    case 'brief':
      return <Brief />;
    default:
      return null;
  }
}
