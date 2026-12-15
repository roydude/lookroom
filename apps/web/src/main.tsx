import { createRoot } from 'react-dom/client';
import { LookroomStudio } from '@lookroom/studio';
import '@lookroom/studio/style.css';
import { BrowserStudioAdapter } from './browserAdapter';
import { CommandSettings, CopilotDrawer } from './CopilotDrawer';
import './style.css';

const adapter = new BrowserStudioAdapter();
createRoot(document.getElementById('root')!).render(
  <LookroomStudio
    adapter={adapter}
    extraCommandSlot={(context) => <CommandSettings {...context} adapter={adapter} />}
    extraHeaderSlot={(context) => <CopilotDrawer {...context} adapter={adapter} />}
  />,
);
