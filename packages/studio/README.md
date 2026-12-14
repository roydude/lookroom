# Lookroom Studio

Run `pnpm build` at the repository root. The CLI discovers the Vite app in `packages/studio/dist` when you start `lookroom studio`. TypeScript also emits the React library and module worker in `packages/studio/build`.

## Mount in a Vite app

```tsx
import { LookroomStudio, type StudioAdapter } from '@lookroom/studio';
import '@lookroom/studio/style.css';

export function Editor({ adapter }: { adapter: StudioAdapter }) {
  return <LookroomStudio adapter={adapter} extraHeaderSlot={<Account />} extraPanelSlot={<Copilot />} />;
}
```

Keep the adapter instance stable across renders. For a CLI-hosted page, use `createLocalStudioAdapter()`. A browser-only implementation can supply its own methods without opening a socket or making CLI requests.

- Return a monotonically increasing `StudioState.revision` and the updated selection from every workspace mutation. The UI batches slider changes for 300 ms and flushes them before selection, history, sync or export.
- Return an sRGB proxy as an image Blob or ImageData from `loadProxy`, a Blob from `loadThumbnail`, and cube text from `loadLut`. The worker parses LUTs once per photo. It first renders small previews, then refines visible variants using the full proxy.
- Implement `addPhotos(files)` to enable the picker and drag-and-drop. Implement `subscribe(listener)` to report workspace changes. Send `null` on reconnect and return a cleanup function.
- Handle any ZIP download inside `exportPhotos` and return a manifest with archive-relative paths. Local exports return filesystem paths.
