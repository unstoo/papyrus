import { z } from 'zod';
export * from './stemmer.js';

export const NormalizedRectSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0).max(1),
  h: z.number().min(0).max(1),
});
export type NormalizedRect = z.infer<typeof NormalizedRectSchema>;

export const OutlineItemSchema: z.ZodType<OutlineItem> = z.lazy(() =>
  z.object({
    title: z.string(),
    pageNumber: z.number().int().positive().nullable(),
    items: z.array(OutlineItemSchema),
  })
);
export interface OutlineItem {
  title: string;
  pageNumber: number | null;
  items: OutlineItem[];
}

export const EmbeddingStatusSchema = z.enum(['pending', 'indexing', 'ready', 'error', 'unavailable']);
export type EmbeddingStatus = z.infer<typeof EmbeddingStatusSchema>;

export const BookSummarySchema = z.object({
  id: z.string(),
  sha256: z.string(),
  title: z.string(),
  author: z.string().nullable(),
  pageCount: z.number().int(),
  lastPage: z.number().int(),
  zoomLevel: z.number(),
  indexedAt: z.string().nullable(),
  embeddingStatus: EmbeddingStatusSchema.default('pending'),
  embeddingModel: z.string().nullable().default(null),
  embeddingChunksDone: z.number().int().default(0),
  embeddingChunksTotal: z.number().int().default(0),
  highlightCount: z.number().int().default(0),
  threadCount: z.number().int().default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BookSummary = z.infer<typeof BookSummarySchema>;

export const BookDetailSchema = BookSummarySchema.extend({
  outline: z.array(OutlineItemSchema).default([]),
});
export type BookDetail = z.infer<typeof BookDetailSchema>;

export const UpdateBookStateSchema = z.object({
  lastPage: z.number().int().positive().optional(),
  zoomLevel: z.number().min(0.4).max(4.0).optional(),
  title: z.string().min(1).max(300).optional(),
  author: z.string().max(200).nullable().optional(),
});
export type UpdateBookStateInput = z.infer<typeof UpdateBookStateSchema>;

export const HighlightColorSchema = z.enum(['amber', 'mint', 'sky', 'rose', 'violet']);
export type HighlightColor = z.infer<typeof HighlightColorSchema>;

export const CreateHighlightSchema = z.object({
  pageNumber: z.number().int().positive(),
  selectedText: z.string().min(1).max(10000),
  prefixText: z.string().max(300).default(''),
  suffixText: z.string().max(300).default(''),
  rects: z.array(NormalizedRectSchema).min(1),
  color: HighlightColorSchema.default('amber'),
  chapterTitle: z.string().max(300).nullable().optional(),
});
export type CreateHighlightInput = z.infer<typeof CreateHighlightSchema>;

export const HighlightSchema = z.object({
  id: z.string(),
  bookId: z.string(),
  pageNumber: z.number().int(),
  selectedText: z.string(),
  prefixText: z.string(),
  suffixText: z.string(),
  rects: z.array(NormalizedRectSchema),
  color: HighlightColorSchema,
  chapterTitle: z.string().nullable(),
  threadId: z.string().nullable(),
  messageCount: z.number().int().default(0),
  attachmentCount: z.number().int().default(0),
  lastQuestion: z.string().nullable().default(null),
  createdAt: z.string(),
});
export type Highlight = z.infer<typeof HighlightSchema>;

export const AttachmentSourceTypeSchema = z.enum(['file', 'url']);
export type AttachmentSourceType = z.infer<typeof AttachmentSourceTypeSchema>;

export const HighlightAttachmentSchema = z.object({
  id: z.string(),
  bookId: z.string(),
  highlightId: z.string(),
  sourceType: AttachmentSourceTypeSchema,
  filePath: z.string().nullable(),
  externalUrl: z.string().nullable(),
  mimeType: z.string().nullable(),
  fileSize: z.number().int().nullable(),
  originalName: z.string().nullable(),
  annotation: z.string(),
  sortOrder: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type HighlightAttachment = z.infer<typeof HighlightAttachmentSchema>;

export const CreateUrlAttachmentSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .refine(
      (val) => {
        try {
          const parsed = new URL(val);
          return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch {
          return false;
        }
      },
      { message: 'URL must use http:// or https://' }
    ),
  annotation: z.string().max(4000).default(''),
});
export type CreateUrlAttachmentInput = z.infer<typeof CreateUrlAttachmentSchema>;

export const UpdateAttachmentSchema = z.object({
  annotation: z.string().max(4000).optional(),
  sortOrder: z.number().int().min(0).optional(),
});
export type UpdateAttachmentInput = z.infer<typeof UpdateAttachmentSchema>;

export const CompanionPresetIdSchema = z.enum([
  'psychology_tutor',
  'plain_english',
  'critical_analysis',
  'bilingual_ru',
]);
export type CompanionPresetId = z.infer<typeof CompanionPresetIdSchema>;

export interface CompanionPreset {
  id: CompanionPresetId;
  label: string;
  description: string;
  systemPrompt: string;
}

export const COMPANION_PRESETS: Record<CompanionPresetId, CompanionPreset> = {
  psychology_tutor: {
    id: 'psychology_tutor',
    label: 'Psychology Tutor',
    description: 'Clear conceptual explanations, everyday examples, and clinical vs. colloquial distinctions.',
    systemPrompt:
      'You are a thoughtful, rigorous psychology reading companion. Explain concepts clearly, distinguish technical/clinical usage from everyday language, give a concrete real-world example when helpful, and stay grounded in the author’s argument. Keep answers focused and scannable unless the reader asks for deep detail. You have local MCP tools (search_book, get_page_text, get_book_toc, list_past_qa) if you need earlier context from this book.',
  },
  plain_english: {
    id: 'plain_english',
    label: 'Plain & Simple',
    description: 'Short, jargon-free explanation of dense sentences or paragraphs.',
    systemPrompt:
      'You are a clear reading companion. Translate dense academic or psychological prose into plain, direct language without losing nuance. Start with a 1-2 sentence core takeaway, then unpack key terms briefly.',
  },
  critical_analysis: {
    id: 'critical_analysis',
    label: 'Critical & Comparative',
    description: 'Contrasts theories, highlights assumptions, and connects to broader psychology.',
    systemPrompt:
      'You are a critical psychology scholar. Help the reader evaluate the passage: identify underlying assumptions, contrast with alternative psychological frameworks or thinkers, and note empirical support or limitations.',
  },
  bilingual_ru: {
    id: 'bilingual_ru',
    label: 'EN + Russian Bridge',
    description: 'Explains in Russian while preserving key English psychological terminology.',
    systemPrompt:
      'Ты внимательный компаньон для чтения книг по психологии на английском языке. Объясняй смысл выделенного фрагмента на естественном русском языке, но сохраняй ключевые английские психологические термины в скобках и объясняй оттенки их значения в контексте автора.',
  },
};

export const QUICK_PROMPTS = [
  { id: 'simplify', label: 'Explain simply', prompt: 'Explain this passage in simple, clear terms.' },
  { id: 'example', label: 'Give example', prompt: 'Give a concrete everyday example that illustrates this concept.' },
  { id: 'why_matters', label: 'Why it matters', prompt: 'Why does the author make this point here, and how does it fit the argument?' },
  { id: 'contrast', label: 'Compare concepts', prompt: 'What related psychological concepts is this similar to or different from?' },
  { id: 'ru_explain', label: 'Объяснить по-русски', prompt: 'Объясни этот фрагмент и его термины понятно на русском языке.' },
] as const;

export const MessageRoleSchema = z.enum(['user', 'assistant', 'system']);
export type MessageRole = z.infer<typeof MessageRoleSchema>;

export const InputModeSchema = z.enum(['text', 'voice', 'preset']);
export type InputMode = z.infer<typeof InputModeSchema>;

export const ThreadMessageSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  role: MessageRoleSchema,
  content: z.string(),
  inputMode: InputModeSchema,
  createdAt: z.string(),
});
export type ThreadMessage = z.infer<typeof ThreadMessageSchema>;

export const ThreadDetailSchema = z.object({
  id: z.string(),
  bookId: z.string(),
  highlightId: z.string(),
  title: z.string().nullable(),
  presetId: CompanionPresetIdSchema,
  cliConversationId: z.string().nullable(),
  highlight: HighlightSchema,
  messages: z.array(ThreadMessageSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ThreadDetail = z.infer<typeof ThreadDetailSchema>;

export const AskQuestionSchema = z.object({
  question: z.string().min(1).max(8000),
  inputMode: InputModeSchema.default('text'),
  presetId: CompanionPresetIdSchema.optional(),
});
export type AskQuestionInput = z.infer<typeof AskQuestionSchema>;

export interface DictDefinition {
  meaning: string;
  examples?: string[];
  translation?: string;
}

export interface DictEntryResult {
  packId: string;
  packName: string;
  sourceLang: string;
  targetLang: string;
  headword: string;
  pos: string | null;
  phonetic: string | null;
  definitions: DictDefinition[];
  synonyms: string[];
}

export interface DictLookupResponse {
  query: string;
  matchedTerm: string | null;
  lemmatized: boolean;
  entries: DictEntryResult[];
}

export interface LlmStreamEvent {
  type: 'delta' | 'tool_use' | 'done' | 'error' | 'thread';
  text?: string;
  toolName?: string;
  threadId?: string;
  messageId?: string;
  error?: string;
}

export interface HealthResponse {
  status: 'ok';
  database: { ok: boolean; booksCount: number };
  dictionary: { ok: boolean; packs: Array<{ id: string; name: string; sourceLang: string; targetLang: string; entryCount: number }> };
  llm: { ok: boolean; provider: string; version?: string; message?: string };
  embeddings: { ok: boolean; provider: string; model: string; message?: string };
}

export interface BookSearchResult {
  mode: 'hybrid' | 'lexical';
  pages: Array<{
    pageNumber: number;
    snippet: string;
    matchType: 'lexical' | 'semantic' | 'hybrid';
    score?: number;
  }>;
  notes: Array<{
    threadId: string;
    highlightId: string;
    pageNumber: number;
    selectedText: string;
    snippet: string;
  }>;
  attachments: Array<{
    attachmentId: string;
    highlightId: string;
    pageNumber: number;
    selectedText: string;
    snippet: string;
  }>;
}
