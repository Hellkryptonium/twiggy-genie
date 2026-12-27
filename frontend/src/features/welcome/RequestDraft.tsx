import { ArrowUp, Flame, Languages, Mic, Utensils, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { isApproval } from '../chat/chat';
import type { useVoice } from '../chat/useVoice';

const ideas = [
  {
    icon: Utensils,
    title: 'Find a dosa',
    text: 'Find a dosa',
  },
  {
    icon: Flame,
    title: 'Spicy under ₹300',
    text: 'Show me something spicy under ₹300.',
  },
  {
    icon: Languages,
    title: 'Try Hinglish',
    text: '₹600 ke andar idli dikhao, peanuts nahi chahiye',
  },
];

export function RequestDraft({
  busy,
  disabled,
  showIdeas,
  voice,
  onSend,
}: {
  busy: boolean;
  disabled: boolean;
  showIdeas: boolean;
  voice: ReturnType<typeof useVoice>;
  onSend: (message: string) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [untyped, setUntyped] = useState(false);
  const [tooLong, setTooLong] = useState(false);
  const blocked = untyped && isApproval(text.trim());
  const cannotSend =
    !text.trim() || busy || disabled || voice.listening || blocked;

  function edit(value: string) {
    voice.cancel();
    voice.clearMicError();
    setTooLong(false);
    // Keep the source through edits such as removing the period in “Yes.”
    if (!value) setUntyped(false);
    setText(value);
  }

  function dictate() {
    if (voice.listening) return voice.cancel();
    setTooLong(false);
    voice.listen((transcript) => {
      const next = [text.trimEnd(), transcript].filter(Boolean).join(' ');
      if (next.length > 1000) {
        setTooLong(true);
        return;
      }
      setUntyped(true);
      edit(next);
      input.current?.focus();
    });
  }

  function send() {
    if (cannotSend) return;
    onSend(text.trim());
    edit('');
    input.current?.focus();
  }

  function draftHint() {
    if (voice.listening) return 'Listening… Say one request.';
    if (blocked)
      return 'Clear the draft and type “yes” or use the checkout button to approve.';
    if (voice.micError) return voice.micError;
    if (tooLong)
      return 'That would exceed 1,000 characters. Try a shorter request.';
    if (untyped) return 'Review your draft before sending.';
    return voice.canListen
      ? 'Your browser may send audio to its speech service.'
      : 'Voice input unavailable here. You can still type.';
  }

  return (
    <section className="w-full" aria-label="Message Genie">
      <div className="rounded-3xl border border-[#ce9b67] bg-porcelain p-4 shadow-[0_5px_12px_#75460c0c] focus-within:ring-2 focus-within:ring-terracotta sm:p-5">
        <textarea
          aria-label="Your food request"
          placeholder={
            showIdeas
              ? 'Tell Genie what you feel like eating…'
              : 'Ask Genie a follow-up…'
          }
          className="block w-full resize-none text-base outline-none placeholder:text-[#856a58] sm:text-lg"
          maxLength={1000}
          rows={2}
          ref={input}
          value={text}
          onPaste={() => setUntyped(true)}
          onDrop={() => setUntyped(true)}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              send();
            }
          }}
          onChange={(event) => {
            if (
              (event.nativeEvent as InputEvent).inputType ===
              'insertFromDictation'
            )
              setUntyped(true);
            edit(event.target.value);
          }}
        />
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {voice.canListen && (
            <button
              type="button"
              disabled={busy || disabled}
              onClick={dictate}
              aria-pressed={voice.listening}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-sand px-3 text-sm font-semibold text-terracotta enabled:hover:bg-[#f8ecda] aria-pressed:bg-[#f8ecda] disabled:opacity-50"
            >
              {voice.listening ? (
                <X size={17} aria-hidden />
              ) : (
                <Mic size={17} aria-hidden />
              )}
              {voice.listening ? 'Cancel' : 'Speak'}
            </button>
          )}
          <Button
            className="ml-auto shrink-0"
            disabled={cannotSend}
            onClick={send}
          >
            {busy ? 'Sending…' : 'Send'} <ArrowUp size={18} aria-hidden />
          </Button>
        </div>
        <p
          role="status"
          className="mt-1 text-left text-xs leading-relaxed text-coffee/80 empty:hidden"
        >
          {draftHint()}
        </p>
      </div>
      {showIdeas && (
        <div className="mt-4 flex flex-wrap justify-center gap-2 sm:mt-5 sm:gap-3">
          {ideas.map((idea) => (
            <Button
              key={idea.title}
              variant="outline"
              onClick={() => {
                edit(idea.text);
                input.current?.focus();
              }}
            >
              <idea.icon size={18} aria-hidden className="text-terracotta" />
              {idea.title}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}
