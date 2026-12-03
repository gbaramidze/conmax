// Описания инструментов MCP. Сами запросы — функции private.mcp_* (миграции 173–175); имена должны совпадать с private.mcp_tool.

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
const place: Prop = { type: 'string', description: 'Only this place and everything inside it: room number ("501"), floor ("3"), code, name or path' }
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

  // Этап 1 (миграция 174)
  tool(
    'search_tasks',
    'Search tasks',
    'Find tasks, issues, RFIs and punch items of a project that this user may see: by words, status, type, assignee or place. Use task for the details.',
    {
      project,
      query: { type: 'string', description: 'Words from the key, title or description; leave out for all' },
      status: { type: 'string', description: 'Default open (not done and not cancelled)', enum: ['open', 'in_progress', 'blocked', 'overdue', 'done', 'all'] },
      type: { type: 'string', description: 'Kind of task', enum: ['task', 'issue', 'rfi', 'punch', 'constraint', 'action_item', 'review'] },
      assignee: { type: 'string', description: '"me", or words from the assignee name or company' },
      place,
      ...paging,
    },
    ['project'],
  ),
  tool(
    'task',
    'Task',
    'One task in detail: description, status, people, dates, place, subtasks and the latest comments.',
    { project, key: { type: 'string', description: 'Task key, for example RTG1-T-7' } },
    ['project', 'key'],
  ),
  tool(
    'boards',
    'Boards',
    'Project boards (Trello-like). Without board: the list of boards this user may see. With board: its columns and cards, filtered by state and words.',
    {
      project,
      board: { type: 'string', description: 'board_id from the list, or the board title' },
      state: { type: 'string', description: 'Which cards, default open (not completed)', enum: ['open', 'overdue', 'done', 'all'] },
      query: { type: 'string', description: 'Words from the card title or description' },
      ...paging,
    },
    ['project'],
  ),
  tool(
    'board_card',
    'Board card',
    'One board card in detail: description, checklists, members, labels and the latest comments.',
    { card_id: { type: 'string', description: 'card_id from boards' } },
    ['card_id'],
  ),
  tool(
    'field_notes',
    'Field notes',
    'Site notes (remarks left on a place, addressed to a person or a contractor), open or done. They are not tasks.',
    {
      project,
      status: { type: 'string', description: 'Default open', enum: ['open', 'done', 'all'] },
      to_me: { type: 'boolean', description: 'Only notes addressed to the connected user' },
      place,
      query: { type: 'string', description: 'Words from the note text, author or addressee' },
      ...paging,
    },
    ['project'],
  ),
  tool(
    'meetings',
    'Meetings',
    'Project meetings with date, status, number of decisions and open action items. Use meeting for the agenda and decisions.',
    {
      project,
      when: { type: 'string', description: 'Default all (newest first); upcoming is sorted from the nearest', enum: ['upcoming', 'past', 'all'] },
      query: { type: 'string', description: 'Words from the key, title or place' },
      ...paging,
    },
    ['project'],
  ),
  tool(
    'meeting',
    'Meeting',
    'One meeting: participants and attendance, agenda with notes, decisions, action items and the minutes summary.',
    { project, key: { type: 'string', description: 'Meeting key, for example ZK7-M-1' } },
    ['project', 'key'],
  ),
  tool(
    'place',
    'Place',
    'Everything about a room, floor, section or building: where it is, what is inside, room type and area, furniture, open tasks and field notes, inspections and plan sheets. Counts include all places inside it.',
    { project, place: { ...place, description: 'Room number ("501"), floor ("3"), code ("R501", "F03"), name or path ("H.F05.R501")' } },
    ['project', 'place'],
  ),
  tool(
    'plans',
    'Plans',
    'Plan sheets and drawings with links that open them. For "the plan of floor 14" or "the scheme of room 1405" call it with place: it returns the sheets attached to that place in Documents first, '
      + 'then its room type plan, sheets where it or the rooms inside it are outlined, and the plan of the floor that contains it, plus scheme pictures. Needs the Documents module.',
    { project, place, query: { type: 'string', description: 'Words from the sheet title or code, to narrow the list. Not needed to find a floor plan: use place' }, ...paging },
    ['project'],
  ),
  tool(
    'inspections',
    'Inspections',
    'Work inspection reports: place, contractor, date, result (A/C/R) and open remarks. Use inspection for the remarks.',
    {
      project,
      place,
      status: { type: 'string', description: 'Default all', enum: ['draft', 'issued', 'all'] },
      result: { type: 'string', description: 'Report result: A accepted, C with comments, R not accepted', enum: ['A', 'C', 'R'] },
      open_remarks_only: { type: 'boolean', description: 'Only reports with unresolved remarks' },
      query: { type: 'string', description: 'Words from the key, title, place or contractor' },
      ...paging,
    },
    ['project'],
  ),
  tool(
    'inspection',
    'Inspection report',
    'One inspection report with its remarks (unresolved first), signatures and linked tasks.',
    { project, key: { type: 'string', description: 'Report key, for example RTG1-IR-13' } },
    ['project', 'key'],
  ),
  tool(
    'schedule',
    'Schedule',
    'Schedule activities and milestones: planned and actual dates, percent complete, critical path, late work. Needs the Schedule module and schedule access.',
    {
      project,
      state: {
        type: 'string',
        description: 'Default not_finished. starting_soon = starts within 14 days',
        enum: ['not_finished', 'late', 'in_progress', 'due_not_started', 'starting_soon', 'critical', 'done', 'all'],
      },
      place,
      query: { type: 'string', description: 'Words from the activity name or contractor' },
      ...paging,
    },
    ['project'],
  ),

  // Этап 2 (миграция 175)
  tool(
    'purchase_requests',
    'Purchase requests',
    'Material purchase requests of a project (or the company OFFICE project for department requests): status, supplier, amount, approvals, what waits for this user. Needs the Procurement module.',
    {
      project,
      show: { type: 'string', description: 'Default active (not delivered, rejected or cancelled). waiting_me = needs this user’s approval, payment or stock answer', enum: ['active', 'waiting_me', 'delivered', 'closed', 'all'] },
      query: { type: 'string', description: 'Words from the key, title, supplier, requester or buyer' },
      ...paging,
    },
    ['project'],
  ),
  tool(
    'purchase_request',
    'Purchase request',
    'One purchase request in detail: items, quotes from suppliers, approvals, delivery, receipts and payments. Prices only for people who may see them.',
    { project, key: { type: 'string', description: 'Request key, for example RTG1-PR-2' } },
    ['project', 'key'],
  ),
  tool(
    'rfqs',
    'Requests for quotation',
    'Requests for quotation (RFQ): status, number of quotes, winner and the linked purchase request.',
    { project, status: { type: 'string', description: 'RFQ status, for example open' }, query: { type: 'string', description: 'Words from the key or title' }, ...paging },
    ['project'],
  ),
  tool(
    'suppliers',
    'Suppliers',
    'The company list of suppliers: category, status, contacts, number of quotes and wins, paid amount in GEL.',
    {
      query: { type: 'string', description: 'Words from the name, category, country or contact' },
      status: { type: 'string', description: 'active or restricted (the company does not buy from them)', enum: ['active', 'restricted'] },
      ...paging,
    },
  ),
  tool(
    'equipment',
    'Equipment on plans',
    'Equipment drawn on plan sheets (cameras, panels, routes…): type, status (planned, installed, checked, defect), room and sheet, with counts by type.',
    {
      project,
      place,
      type: { type: 'string', description: 'Words from the equipment type, for example "camera"' },
      status: { type: 'string', description: 'Equipment status', enum: ['planned', 'installed', 'checked', 'defect'] },
      query: { type: 'string', description: 'Words from the type, label, variant or notes' },
      ...paging,
    },
    ['project'],
  ),
  tool(
    'changes',
    'Contract changes',
    'Change requests: reason, cost and schedule impact, status and decision, with totals. Needs the Contracts module and change access.',
    {
      project,
      status: { type: 'string', description: 'Default all. open = draft, assessment or approval', enum: ['open', 'draft', 'assessment', 'approval', 'approved', 'rejected', 'implemented', 'cancelled', 'all'] },
      key: { type: 'string', description: 'One change by key' },
      query: { type: 'string', description: 'Words from the key, title, description or reason' },
      ...paging,
    },
    ['project'],
  ),
  tool(
    'risks',
    'Risks',
    'Project risk register: probability, impact, score, cost and schedule impact, owner, response and mitigation. Sorted by score.',
    {
      project,
      status: { type: 'string', description: 'Default active (all except closed)', enum: ['active', 'open', 'monitoring', 'occurred', 'closed', 'all'] },
      category: { type: 'string', description: 'Risk category', enum: ['design', 'procurement', 'contractor', 'site', 'regulatory', 'financial', 'safety', 'weather', 'other'] },
      min_score: { type: 'integer', description: 'Only risks with at least this score (1–25)', minimum: 1, maximum: 25 },
      query: { type: 'string', description: 'Words from the key, title, description or mitigation' },
      ...paging,
    },
    ['project'],
  ),
  tool(
    'cost_control',
    'Cost and schedule control (EVM)',
    'Earned value today: planned value, earned value, actual cost, CPI, SPI, forecast at completion, by budget item, and the most lagging work. Needs budget access and the Budget and Schedule modules.',
    { project },
    ['project'],
  ),
  tool(
    'contractors',
    'Contractors',
    'Companies working on the project: people on the project, disciplines, active work items, open and overdue tasks. Needs the Staffing module.',
    { project, query: { type: 'string', description: 'Words from the company name' } },
    ['project'],
  ),
  tool(
    'site_walks',
    'Site walks and checks',
    'Site walks (progress reports by foremen and independent quantity checks) with results and blocked work, plus open discrepancies between reported and checked quantities.',
    { project, kind: { type: 'string', description: 'Default all', enum: ['report', 'check', 'all'] }, place, ...paging },
    ['project'],
  ),
  tool(
    'signals',
    'Signals',
    'Automatic warnings from project data (late work, blocked tasks, budget overruns…) with severity and facts.',
    {
      project,
      status: { type: 'string', description: 'Default open', enum: ['open', 'resolved', 'dismissed', 'all'] },
      severity: { type: 'string', description: 'This severity and higher', enum: ['info', 'warning', 'high', 'critical'] },
      query: { type: 'string', description: 'Words from the title or rule' },
      ...paging,
    },
    ['project'],
  ),
  tool(
    'work_progress',
    'Work progress and quantities',
    'Work items with planned, approved and pending quantities, percent done, late work and disputed checks, by place, contractor or discipline. Needs the Schedule module.',
    {
      project,
      state: { type: 'string', description: 'Default not_done', enum: ['not_done', 'not_started', 'in_progress', 'late', 'waiting_approval', 'disputed', 'done', 'all'] },
      place,
      query: { type: 'string', description: 'Words from the work name, contractor or discipline' },
      ...paging,
    },
    ['project'],
  ),
  tool(
    'daily_logs',
    'Daily logs',
    'Daily site logs: weather, people and equipment on site, work done, events, stoppages.',
    {
      project,
      from: { type: 'string', description: 'First date, YYYY-MM-DD' },
      to: { type: 'string', description: 'Last date, YYYY-MM-DD' },
      stopped_only: { type: 'boolean', description: 'Only days when work was stopped' },
      query: { type: 'string', description: 'Words from the log texts' },
      ...paging,
    },
    ['project'],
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
