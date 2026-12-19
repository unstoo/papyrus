import type { LlmStreamEvent } from '@papyrus/shared';

export interface LlmQueryInput {
  bookId: string;
  threadId: string;
  highlightId: string;
  cliConversationId?: string | null;
  userQuestion: string;
  systemPrompt: string;
  contextPacket: {
    bookTitle: string;
    author: string | null;
    chapterTitle: string | null;
    pageNumber: number;
    selectedText: string;
    surroundingText: string;
    attachmentAnnotations?: string[];
  };
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export interface LlmHealth {
  ok: boolean;
  provider: string;
  version?: string;
  message?: string;
}

export interface LlmProvider {
  readonly name: string;
  checkHealth(): Promise<LlmHealth>;
  streamAnswer(input: LlmQueryInput, signal: AbortSignal): AsyncIterable<LlmStreamEvent>;
}
