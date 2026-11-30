// Описания инструментов MCP. Сами запросы — функции private.mcp_* (миграция 173); имена должны совпадать с private.mcp_tool.

type Prop = { type: 'string' | 'boolean' | 'integer'; description: string; enum?: string[]; minimum?: number; maximum?: number }
export interface Tool {
  name: string
  title: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, Prop>; required?: string[]; additionalProperties: false }
  annotations: { readOnlyHint: true; destructiveHint: false; idempotentHint: true; openWorldHint: false }
}

const project: Prop = { type: 'string', description: 'Project code, for example RTG1 (see list_projects)' }
const floor: Prop = { type: 'string', description: 'Floor: number ("3"), name, code ("F03") or full path ("K1.S1.F03")' }
const paging: Record<string, Prop> = {
  limit: { type: 'integer', description: 'Rows per page (default 50)', minimum: 1, maximum: 100 },
  offset: { type: 'integer', description: 'Rows to skip, for the next page', minimum: 0, maximum: 100000 },
}

const tool = (name: string, title: string, description: string, properties: Record<string, Prop>, required: string[] = []): Tool => ({
  name,
  title,
  description,
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
})

export const TOOLS: Tool[] = [
  tool('list_projects', 'Projects', 'Projects this user can see, and whether the user can see their budget.', {}),
  tool('my_tasks', 'My tasks', 'Open tasks assigned to the connected user, with due dates and overdue marks.', {
    project: { ...project, description: 'Project code; leave out for all projects' },
    overdue_only: { type: 'boolean', description: 'Only overdue tasks' },
    ...paging,
  }),
  tool(
    'find_budget_items',
    'Find budget items',
    'Find budget items by words in the code or name (names can be in English, Georgian or Russian: try all). Returns budget, commitments, actual cost and the next forecast month. Use it for "how much did we spend on…" and "where is the budget exceeded". Needs budget access.',
    {
      project,
      query: { type: 'string', description: 'Words to find; leave out for all items' },
      over_budget_only: { type: 'boolean', description: 'Only items where actual cost or commitments exceed the budget' },
      ...paging,
    },
    ['project'],
  ),
  tool(
    'budget_item',
    'Budget item',
    'One budget item or section in detail: budget, actual cost, latest cost records, monthly forecast (next expected spending) and unpaid purchase payments. Needs budget access.',
    {
      project,
      code: { type: 'string', description: 'Item code from find_budget_items' },
      name: { type: 'string', description: 'Exact item name, only if several items have the same code' },
    },
    ['project', 'code'],
  ),
  tool(
    'search_documents',
    'Search documents',
    'Full-text search in project documents: specifications, guidelines, contracts. Returns excerpts with the document title and revision. Use it for questions about materials and brands. Then use read_document to check the context.',
    { project, query: { type: 'string', description: 'Words to find. Short queries work best; "quotes" search for an exact phrase, "or" combines options' } },
    ['project', 'query'],
  ),
  tool(
    'read_document',
    'Read document',
    'Read up to 6000 characters of a document version found by search_documents.',
    {
      version_id: { type: 'string', description: 'version_id from search_documents' },
      find: { type: 'string', description: 'Exact text to jump to' },
      offset: { type: 'integer', description: 'Character to start from (next_offset from the previous answer)', minimum: 0, maximum: 1000000 },
    },
    ['version_id'],
  ),
  tool(
    'list_rooms',
    'Rooms',
    'List of rooms, with floor, room type and area, plus the number of rooms by type.',
    { project, floor, type: { type: 'string', description: 'Words from the room type, for example "king"' }, ...paging },
    ['project'],
  ),
  tool(
    'furniture_status',
    'Furniture by room',
    'Furniture (FF&E) status by room. Use it for "where is furniture not installed". By default returns rooms where it is not installed or only partly installed.',
    {
      project,
      floor,
      state: {
        type: 'string',
        description: 'Which rooms to list. not_complete = not_installed + partly_installed; no_list = no furniture list is filled in',
        enum: ['not_complete', 'not_installed', 'partly_installed', 'installed', 'no_list', 'all'],
      },
      ...paging,
    },
    ['project'],
  ),
  tool(
    'floor_work',
    'Work on a floor',
    'Work on a floor and in all its rooms: started work, work that should have started, schedule activities and open tasks.',
    { project, floor },
    ['project', 'floor'],
  ),
]

/** Пропускает только описанные параметры нужного типа: в базу не уходит ничего лишнего. */
export function checkArgs(t: Tool, input: unknown): { args: Record<string, string | number | boolean> } | { error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Arguments must be an object' }
  const props = t.inputSchema.properties
  const args: Record<string, string | number | boolean> = {}
  for (const [k, v] of Object.entries(input)) {
    const prop = Object.hasOwn(props, k) ? props[k] : undefined
    if (!prop) return { error: `Unknown argument: ${k.slice(0, 40)}` }
    if (v === null || v === undefined) continue
    if (prop.type === 'integer') {
      if (!Number.isInteger(v) || (v as number) < (prop.minimum ?? 0) || (v as number) > (prop.maximum ?? 100000)) return { error: `Invalid value of ${k}` }
    } else if (typeof v !== prop.type) return { error: `Invalid value of ${k}` }
    else if (typeof v === 'string' && (v.length > 300 || v.includes('\u0000') || (prop.enum && !prop.enum.includes(v)))) return { error: `Invalid value of ${k}` }
    args[k] = v as string | number | boolean
  }
  for (const k of t.inputSchema.required ?? []) {
    if (args[k] === undefined || (typeof args[k] === 'string' && !(args[k] as string).trim())) return { error: `Missing argument: ${k}` }
  }
  return { args }
}
