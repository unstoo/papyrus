import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { LlmStreamEvent } from '@papyrus/shared';
import type { LlmHealth, LlmProvider, LlmQueryInput } from './provider.js';

const execFileAsync = promisify(execFile);

export interface AgyCliProviderOptions {
  bin: string;
  model?: string;
  effort?: string;
  cwd?: string;
}

export function buildCompanionPrompt(input: LlmQueryInput): string {
  const sections: string[] = [
    `[SYSTEM INSTRUCTIONS]\n${input.systemPrompt}`,
    [
      '[BOOK CONTEXT]',
      `Book ID: ${input.bookId}`,
      `Title: ${input.contextPacket.bookTitle}`,
      input.contextPacket.author ? `Author: ${input.contextPacket.author}` : null,
      input.contextPacket.chapterTitle ? `Chapter: ${input.contextPacket.chapterTitle}` : null,
      `Page: ${input.contextPacket.pageNumber}`,
    ]
      .filter(Boolean)
      .join('\n'),
    `[HIGHLIGHTED PASSAGE]\n"""\n${input.contextPacket.selectedText}\n"""`,
    `[SURROUNDING TEXT (same page)]\n"""\n${input.contextPacket.surroundingText}\n"""`,
  ];

  const attachmentAnnotations = (input.contextPacket.attachmentAnnotations ?? [])
    .map((a) => a.trim())
    .filter(Boolean);
  if (attachmentAnnotations.length > 0) {
    sections.push(
      `[ATTACHED IMAGE ANNOTATIONS]\n${attachmentAnnotations.map((a) => `- ${a}`).join('\n')}`
    );
  }

  if (input.history.length > 0) {
    const recent = input.history.slice(-8);
    const formattedHistory = recent
      .map((m) => `${m.role === 'user' ? 'Reader' : 'Companion'}: ${m.content}`)
      .join('\n\n');
    sections.push(`[PREVIOUS DISCUSSION ON THIS PASSAGE]\n${formattedHistory}`);
  }

  sections.push(
    `[READER QUESTION]\n${input.userQuestion}\n\nRespond directly in clean Markdown. Do not repeat the full passage unless quoting a short phrase. Use plain text for single letters, variables, and numbers (e.g. "n-dimensional", not "$n$-dimensional"); reserve LaTeX math ($...$) only for multi-term formulas.`
  );

  return sections.join('\n\n');
}

export class AgyCliProvider implements LlmProvider {
  readonly name = 'agy-cli';

  constructor(private readonly opts: AgyCliProviderOptions) {}

  async checkHealth(): Promise<LlmHealth> {
    try {
      const { stdout } = await execFileAsync(this.opts.bin, ['--version'], {
        timeout: 4000,
      });
      const version = stdout.trim();
      return {
        ok: true,
        provider: this.name,
        version,
        message: `Antigravity CLI (${version}) ready`,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        provider: this.name,
        message: `Could not run "${this.opts.bin}": ${message}. Install antigravity-cli or set PAPYRUS_AGY_BIN.`,
      };
    }
  }

  async *streamAnswer(input: LlmQueryInput, signal: AbortSignal): AsyncIterable<LlmStreamEvent> {
    const prompt = buildCompanionPrompt(input);
    const args: string[] = ['-p', prompt];

    if (this.opts.model) {
      args.push('--model', this.opts.model);
    }
    if (this.opts.effort) {
      args.push('--effort', this.opts.effort);
    }

    const child = spawn(this.opts.bin, args, {
      cwd: this.opts.cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });

    const onAbort = () => {
      if (!child.killed) {
        child.kill('SIGTERM');
      }
    };
    signal.addEventListener('abort', onAbort, { once: true });

    let stderrBuf = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderrBuf += chunk;
    });

    const queue: Array<LlmStreamEvent> = [];
    let notify: (() => void) | null = null;
    let finished = false;

    const push = (ev: LlmStreamEvent) => {
      queue.push(ev);
      if (notify) {
        const fn = notify;
        notify = null;
        fn();
      }
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (chunk.length > 0) {
        push({ type: 'delta', text: chunk });
      }
    });

    child.on('error', (err) => {
      finished = true;
      push({ type: 'error', error: `Failed to launch agy CLI: ${err.message}` });
    });

    child.on('close', (code, sig) => {
      finished = true;
      if (signal.aborted) {
        push({ type: 'done' });
        return;
      }
      if (code === 0) {
        push({ type: 'done' });
      } else {
        const detail = stderrBuf.trim() || `agy exited with code ${code ?? 'null'} (signal ${sig ?? 'none'})`;
        push({ type: 'error', error: detail });
      }
    });

    try {
      while (!finished || queue.length > 0) {
        if (queue.length === 0) {
          await new Promise<void>((resolve) => {
            notify = resolve;
          });
        }
        while (queue.length > 0) {
          const ev = queue.shift()!;
          yield ev;
        }
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
      if (!child.killed && child.exitCode === null) {
        child.kill('SIGTERM');
      }
    }
  }
}
