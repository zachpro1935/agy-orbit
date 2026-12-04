export interface RawToolCall {
  name: string;
  args?: Record<string, unknown>;
}

export interface TranscriptLine {
  step_index?: number;
  source?: string;
  type?: string;
  status?: string;
  created_at?: string;
  model?: string;
  input_tokens?: number;
  cache_read_tokens?: number;
  output_tokens?: number;
  tool_calls?: RawToolCall[];
  thinking?: string;
  content?: string;
  error?: string;
  truncated_fields?: string[];
}

export interface CurrencyConfig {
  primary: 'USD';
  secondary: 'VND';
  usdToVnd: number;
}

export interface ModelRates {
  inputPer1M: number;
  cacheReadPer1M: number;
  outputPer1M: number;
}

export interface ModelPricingEntry extends ModelRates {
  id: string;
  displayName: string;
  contextWindow: number;
  longContextThreshold?: number;
  longContextRates?: ModelRates;
}

export interface PricingConfig {
  version: number;
  currency: CurrencyConfig;
  fallback: Omit<ModelPricingEntry, 'id'>;
  models: ModelPricingEntry[];
}

export interface OptimumWeights {
  context: number;
  cache: number;
  creep: number;
  depth: number;
}

export interface OptimumScoreConfig {
  effectiveContextLimit: number;
  minStepsForScore: number;
  continueThreshold: number;
  nearLimitThreshold: number;
  turnDepthSoftLimit: number;
  creepBaselineTokens: number;
  weights: OptimumWeights;
}

export interface WebMirrorConfig {
  autoStart: boolean;
  port: number;
}

export interface BudgetConfig {
  enabled: boolean;
  sessionUsdLimit: number;
  dailyUsdLimit: number;
  warnAtPct: number;
  browserNotify: boolean;
}

export interface OrbitSettings {
  version: number;
  billingMode: 'subscription' | 'api';
  optimum: OptimumScoreConfig;
  webMirror: WebMirrorConfig;
  budgets: BudgetConfig;
  extraScanRoots: string[];
  enableConversationService: boolean;
  pollIntervalMs: number;
}

export type BudgetAlertLevel = 'ok' | 'warning' | 'exceeded';

export interface BudgetMetricAlert {
  level: BudgetAlertLevel;
  spentUsd: number;
  spentVnd: number;
  limitUsd: number;
  limitVnd: number;
  pct: number;
  remainingUsd: number;
}

export interface BudgetEvaluation {
  enabled: boolean;
  session: BudgetMetricAlert;
  daily: BudgetMetricAlert;
  highestLevel: BudgetAlertLevel;
}

export interface StepCostBreakdown {
  modelMatchedId: string;
  modelDisplayName: string;
  isEstimated: boolean;
  isLongContextTier: boolean;
  newInputUsd: number;
  cacheReadUsd: number;
  outputUsd: number;
  totalUsd: number;
  cacheSavingsUsd: number;
  totalVnd: number;
  cacheSavingsVnd: number;
}

export interface ToolCallRecord {
  name: string;
  argsSizeChars: number;
  outputSizeChars: number;
  estimatedTokens: number;
}

export interface ParsedStep {
  stepIndex: number;
  createdAt: string;
  dateKey: string;
  turnIndex: number;
  turnPromptSnippet: string;
  model: string;
  modelDisplayName: string;
  isEstimated: boolean;
  isLongContextTier: boolean;
  newInputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  totalContextTokens: number;
  deltaContext: number;
  cacheHitRate: number;
  compactedBefore?: boolean;
  toolCalls: ToolCallRecord[];
  cost: StepCostBreakdown;
}

export interface ToolUsageStat {
  toolName: string;
  calls: number;
  estimatedTokens: number;
  sharePct: number;
  avgTokensPerCall: number;
}

export type OptimumStatus = 'just_started' | 'continue' | 'near_limit' | 'start_fresh';

export interface OptimumScoreFactor {
  key: 'context' | 'cache' | 'creep' | 'depth';
  label: string;
  score: number;
  weight: number;
  detail: string;
}

export interface OptimumScoreResult {
  score: number;
  status: OptimumStatus;
  label: string;
  effectiveContextLimit: number;
  modelContextWindow: number;
  factors: OptimumScoreFactor[];
}

export type SessionSourceKind = 'desktop' | 'cli' | 'custom';

export interface ConversationMetadata {
  id: string;
  title?: string;
  summary?: string;
  projectId?: string;
  tags?: string[];
  runState?: string;
  parentConversationId?: string;
  rootConversationId?: string;
  updateTime?: string;
}

export interface SpawnedSubagentRef {
  conversationId: string;
  role?: string;
  typeName?: string;
  spawnedAtStep: number;
}

export interface SubagentChildSummary {
  conversationId: string;
  title: string;
  role?: string;
  typeName?: string;
  activeModelDisplayName: string;
  plannerStepCount: number;
  totalTokens: number;
  totalCostUsd: number;
  totalCostVnd: number;
  optimumScore: number;
  optimumStatus: OptimumStatus;
  isLikelyActive: boolean;
}

export interface SubagentRollup {
  parentId: string;
  parentTitle: string;
  mainCostUsd: number;
  mainCostVnd: number;
  mainTokens: number;
  subagentCount: number;
  subagentsCostUsd: number;
  subagentsCostVnd: number;
  subagentsTokens: number;
  combinedCostUsd: number;
  combinedCostVnd: number;
  combinedTokens: number;
  children: SubagentChildSummary[];
}

export interface DailyBucket {
  date: string; // YYYY-MM-DD (local time)
  steps: number;
  tokens: number;
  costUsd: number;
  costVnd: number;
  savingsUsd: number;
}

export interface HourlyBucket {
  hourKey: string; // YYYY-MM-DDTHH (local time)
  timestampMs: number; // start of local hour
  steps: number;
  tokens: number;
  costUsd: number;
  costVnd: number;
}

export interface QuotaPool {
  id: string;
  label: string;
  models: string[];
  remainingPct: number;
  usedPct: number;
  resetTime?: string;
}

export interface RollingUsageWindow {
  windowHours: number;
  steps: number;
  tokens: number;
  costUsd: number;
  costVnd: number;
  sessions: number;
}

export interface QuotaOverview {
  liveAvailable: boolean;
  planName?: string;
  teamsTier?: string;
  availablePromptCredits?: number;
  monthlyPromptCredits?: number;
  availableFlowCredits?: number;
  monthlyFlowCredits?: number;
  pools: QuotaPool[];
  rolling5h: RollingUsageWindow;
  rolling7d: RollingUsageWindow;
  fetchedAt: string;
  note?: string;
}

export interface ModelBucket {
  model: string;
  steps: number;
  tokens: number;
  costUsd: number;
  costVnd: number;
}

export interface HandoffContext {
  firstUserRequest: string;
  latestUserRequest: string;
  touchedFiles: string[];
  recentCommands: string[];
  lastAssistantExcerpt: string;
  lastError?: string;
}

export interface HandoffPayload {
  conversationId: string;
  title: string;
  freshSessionPrompt: string;
  summarizeRequestPrompt: string;
  stats: {
    optimumScore: number;
    optimumLabel: string;
    currentContextTokens: number;
    effectiveContextLimit: number;
    totalCostUsd: number;
    totalCostVnd: number;
    touchedFilesCount: number;
    commandsCount: number;
  };
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseUrl: string;
  checkedAt: string;
  note?: string;
  updateCommands: {
    agyCli: string;
    windowsPs: string;
    unixSh: string;
  };
}

export interface SessionSummary {
  conversationId: string;
  title: string;
  source: SessionSourceKind;
  transcriptPath: string;
  mtimeMs: number;
  startedAt: string;
  updatedAt: string;
  isLikelyActive: boolean;
  runState?: string;
  projectId?: string;
  tags: string[];
  parentConversationId?: string;
  subagentCount: number;
  planExecute?: boolean;
  archived?: boolean;
  lastUserViewMs?: number;
  activeModel: string;
  activeModelDisplayName: string;
  modelContextWindow: number;
  plannerStepCount: number;
  turnCount: number;
  currentContextTokens: number;
  totalNewInputTokens: number;
  totalCacheReadTokens: number;
  totalOutputTokens: number;
  cacheHitRate: number;
  totalCostUsd: number;
  totalCostVnd: number;
  cacheSavingsUsd: number;
  cacheSavingsVnd: number;
  hasEstimatedPricing: boolean;
  optimumScore: number;
  optimumStatus: OptimumStatus;
  optimumLabel: string;
}

export interface CachedSessionEntry {
  conversationId: string;
  transcriptPath: string;
  source: SessionSourceKind;
  mtimeMs: number;
  size: number;
  firstUserSnippet: string;
  startedAt: string;
  summary: SessionSummary;
  dailyBuckets: Record<string, DailyBucket>;
  hourlyBuckets: Record<string, HourlyBucket>;
  modelBuckets: Record<string, ModelBucket>;
  spawnedSubagents: SpawnedSubagentRef[];
}

export interface IndexCacheFile {
  version: number;
  configFingerprint: string;
  entries: Record<string, CachedSessionEntry>;
}

export type OverviewRange = '7d' | '30d' | '90d' | '365d' | 'all';

export interface HeatmapCell {
  date: string;
  steps: number;
  tokens: number;
  costUsd: number;
  costVnd: number;
  sessions: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface TrendBucket {
  key: string;
  label: string;
  steps: number;
  tokens: number;
  costUsd: number;
  costVnd: number;
  savingsUsd: number;
  sessions: number;
}

export interface ModelBreakdownItem {
  model: string;
  steps: number;
  tokens: number;
  costUsd: number;
  costVnd: number;
  sharePct: number;
}

export interface GlobalOverviewData {
  range: OverviewRange;
  source: 'all' | SessionSourceKind;
  currency: CurrencyConfig;
  totals: {
    sessionCount: number;
    mainSessionCount: number;
    subagentSessionCount: number;
    totalSteps: number;
    totalTokens: number;
    totalCostUsd: number;
    totalCostVnd: number;
    totalSavingsUsd: number;
    totalSavingsVnd: number;
    todayCostUsd: number;
    todayCostVnd: number;
  };
  heatmap: HeatmapCell[];
  trends: {
    daily: TrendBucket[];
    weekly: TrendBucket[];
    monthly: TrendBucket[];
  };
  modelBreakdown: ModelBreakdownItem[];
  subagentRollups: SubagentRollup[];
  sessions: SessionSummary[];
  budget: BudgetEvaluation;
  quota?: QuotaOverview;
}

export interface SessionDetail {
  summary: SessionSummary;
  steps: ParsedStep[];
  tools: ToolUsageStat[];
  optimum: OptimumScoreResult;
  currency: CurrencyConfig;
  warnings: string[];
  subagentRollup?: SubagentRollup;
  budget?: BudgetEvaluation;
  quota?: QuotaOverview;
  todayCostUsd: number;
  todayCostVnd: number;
}

export interface WebMirrorStatus {
  running: boolean;
  port: number | null;
  url: string | null;
  sidebarUrl: string | null;
  error?: string;
}

export type ExportFormat = 'csv' | 'json';
