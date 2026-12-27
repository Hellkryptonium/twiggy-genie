import { useCallback, useEffect, useRef, useState } from 'react';
import { allergens } from '../profile/profile';
import type { Turn } from './chat';

// The DOM types include the recognition events, but not the constructor.
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (event: SpeechRecognitionEvent) => void;
  onerror: (event: SpeechRecognitionErrorEvent) => void;
  onend: () => void;
  start(): void;
  abort(): void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

// Use the displayed order and totals. Never read the shopper's message or tool events.
export function spokenReply({ reply, dishes }: Turn) {
  let text = reply;
  if (dishes?.length) {
    const lines = reply.split('\n');
    const lead = lines.length > dishes.length ? lines[0] : '';
    const options = dishes.map((dish, index) => {
      const count = dish.quantity ?? 1;
      const label =
        count === 1 ? dish.name : count + ' portions of ' + dish.name;
      const contains = dish.allergens.length
        ? ' Contains ' +
          dish.allergens.map((a) => allergens[a]).join(', ') +
          '.'
        : '';
      return `Option ${index + 1}. ${label} from ${dish.restaurant_name}. ${count * dish.price} rupees. ${dish.eta_minutes} minutes.${contains}`;
    });
    text = [lead, ...options].join(' ').trim();
  }
  return text
    .replace(
      /₹([\d,]+)/g,
      (_, amount: string) => amount.replaceAll(',', '') + ' rupees',
    )
    .replace(/\bmin\b/g, 'minutes')
    .replaceAll(' × ', ' times ')
    .replaceAll(' · ', '. ')
    .replaceAll('Reply yes', 'Type yes');
}

export function useVoice(disabled: boolean) {
  const browser = window as SpeechWindow;
  const Recognizer =
    browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  const mic = useRef<Recognition | null>(null);
  const audio = useRef<SpeechSynthesisUtterance | null>(null);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState<Turn>();
  const [micError, setMicError] = useState('');
  const [playbackError, setPlaybackError] = useState<Turn>();

  const stop = useCallback(() => {
    if (!audio.current) return;
    audio.current = null;
    setSpeaking(undefined);
    window.speechSynthesis.cancel();
  }, []);

  const cancel = useCallback(() => {
    const current = mic.current;
    if (!current) return;
    mic.current = null;
    setListening(false);
    current.abort();
  }, []);

  useEffect(() => {
    function reset() {
      cancel();
      stop();
    }
    if (disabled) reset();
    function onVisibility() {
      if (document.hidden) reset();
    }
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      reset();
    };
  }, [disabled, cancel, stop]);

  function listen(onTranscript: (text: string) => void) {
    if (disabled || !Recognizer || mic.current) return;
    stop();
    setMicError('');
    try {
      const session = new Recognizer();
      mic.current = session;
      session.lang = 'en-IN';
      session.continuous = false;
      session.interimResults = false;
      session.onresult = ({ results }) => {
        const result = results[0];
        if (mic.current !== session || !result?.isFinal) return;
        const transcript = result[0]?.transcript.trim();
        cancel();
        if (transcript) onTranscript(transcript);
        else setMicError('No speech detected. Try again or type your request.');
      };
      session.onerror = ({ error }) => {
        if (mic.current !== session) return;
        mic.current = null;
        setListening(false);
        setMicError(
          error === 'not-allowed' || error === 'service-not-allowed'
            ? 'Microphone access denied. You can still type your request.'
            : 'Couldn’t hear you. Try again or type your request.',
        );
      };
      session.onend = () => {
        if (mic.current !== session) return;
        mic.current = null;
        setListening(false);
        setMicError('No speech detected. Try again or type your request.');
      };
      setListening(true);
      session.start();
    } catch {
      mic.current = null;
      setListening(false);
      setMicError('Voice input unavailable. You can still type your request.');
    }
  }

  function play(turn: Turn) {
    if (disabled || mic.current) return;
    stop();
    setPlaybackError(undefined);
    try {
      const utterance = new SpeechSynthesisUtterance(spokenReply(turn));
      const voices = window.speechSynthesis.getVoices?.() ?? [];
      const english =
        voices.find((v) => /^en[-_]IN$/i.test(v.lang)) ??
        voices.find((v) => /^en\b/i.test(v.lang) && v.localService);
      if (english) utterance.voice = english;
      utterance.lang = english?.lang ?? 'en-IN';
      audio.current = utterance;
      setSpeaking(turn);
      const finish = (failed: boolean) => {
        if (audio.current !== utterance) return;
        audio.current = null;
        setSpeaking(undefined);
        if (failed) setPlaybackError(turn);
      };
      utterance.onend = () => finish(false);
      utterance.onerror = () => finish(true);
      window.speechSynthesis.speak(utterance);
    } catch {
      audio.current = null;
      setSpeaking(undefined);
      setPlaybackError(turn);
    }
  }

  return {
    canListen: !!Recognizer,
    listening,
    listen,
    cancel,
    micError,
    clearMicError: () => setMicError(''),
    canPlay: !!window.speechSynthesis && !!window.SpeechSynthesisUtterance,
    speaking,
    play,
    stop,
    playbackError,
  };
}
