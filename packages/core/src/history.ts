import { z } from 'zod';
import { recipeSchema, diffRecipes, createDefaultRecipe, type Recipe } from './recipe.js';
export const historyEntrySchema = z.strictObject({
  actor: z.string().min(1),
  timestamp: z.iso.datetime({ offset: true }),
  action: z.enum(['begin', 'edit', 'undo', 'redo']),
  before: recipeSchema,
  after: recipeSchema,
});
export const workspaceStateSchema = z.strictObject({
  version: z.literal('1.0'),
  image: z.string().nullable(),
  variant: z.string().nullable(),
  split: z.number().min(0).max(1),
  recipe: recipeSchema,
  undo: z.array(recipeSchema),
  redo: z.array(recipeSchema),
});
export type HistoryEntry = z.infer<typeof historyEntrySchema>;
export type WorkspaceState = z.infer<typeof workspaceStateSchema>;
export const createWorkspaceState = (recipe = createDefaultRecipe()) =>
  workspaceStateSchema.parse({
    version: '1.0',
    image: null,
    variant: null,
    split: 0.5,
    recipe,
    undo: [],
    redo: [],
  });
export function transition(
  state: WorkspaceState,
  action: HistoryEntry['action'],
  actor: string,
  timestamp: string,
  next?: Recipe,
) {
  const { recipe, undo, redo } = state;
  const after =
    action === 'edit' ? next : action === 'undo' ? undo.at(-1) : action === 'redo' ? redo.at(-1) : recipe;
  if (!after) throw new Error('No recipe for ' + action);
  const entry = historyEntrySchema.parse({ actor, timestamp, action, before: recipe, after });
  const result = { ...state, recipe: after };
  if (action === 'undo') {
    result.undo = undo.slice(0, -1);
    result.redo = [...redo, recipe];
  }
  if (action === 'redo' || action === 'edit') {
    result.undo = [...undo, recipe];
    result.redo = action === 'edit' ? [] : redo.slice(0, -1);
  }
  return { state: workspaceStateSchema.parse(result), entry };
}
export const checkpoint = (state: WorkspaceState, actor: string, timestamp: string) =>
  transition(state, 'begin', actor, timestamp);
export function diffSinceLastAction(history: HistoryEntry[], actor: string) {
  const last = history.findLastIndex((e) => e.actor === actor);
  return history
    .slice(last + 1)
    .filter((e) => e.action !== 'begin')
    .map((e) => ({ actor: e.actor, timestamp: e.timestamp, changes: diffRecipes(e.before, e.after) }));
}
export const parseHistory = (jsonl: string) =>
  jsonl
    .split(/\r?\n/)
    .filter((s) => s.trim())
    .map((s) => historyEntrySchema.parse(JSON.parse(s)));
export const serializeHistory = (entries: HistoryEntry[]) =>
  entries.map((entry) => JSON.stringify(historyEntrySchema.parse(entry)) + '\n').join('');
