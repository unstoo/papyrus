import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function useVoiceInput(options: {
  lang?: string;
  onTranscript: (text: string, isFinal: boolean) => void;
}) {
  const supported = typeof window !== 'undefined' && getSpeechRecognitionCtor() !== null;
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const finalAccumRef = useRef('');
  const onTranscriptRef = useRef(options.onTranscript);
  onTranscriptRef.current = options.onTranscript;

  const stop = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    setListening(false);
  }, []);

  const start = useCallback(
    (initialText = '') => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        setError('Voice input requires Chrome, Edge, Safari, or Arc.');
        return;
      }
      setError(null);
      finalAccumRef.current = initialText ? initialText.trim() + ' ' : '';

      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = options.lang || 'en-US';

      rec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const res = ev.results[i];
          const text = res[0]?.transcript ?? '';
          if (res.isFinal) {
            finalAccumRef.current += text.trim() + ' ';
          } else {
            interim += text;
          }
        }
        const combined = (finalAccumRef.current + interim).trim();
        onTranscriptRef.current(combined, interim.length === 0);
      };

      rec.onerror = (ev) => {
        if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
          setError(`Voice error: ${ev.error}`);
        }
        setListening(false);
      };

      rec.onend = () => {
        setListening(false);
      };

      recRef.current = rec;
      try {
        rec.start();
        setListening(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not start microphone');
        setListening(false);
      }
    },
    [options.lang]
  );

  useEffect(() => {
    return () => {
      try {
        recRef.current?.abort();
      } catch {
        // ignore
      }
    };
  }, []);

  return { supported, listening, error, start, stop };
}
