import { createRoot } from 'react-dom/client';
import { LookroomStudio, createLocalStudioAdapter } from './index.js';
import './style.css';
createRoot(document.getElementById('root')!).render(<LookroomStudio adapter={createLocalStudioAdapter()} />);
