import { ArrowUp, Check, Copy } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import chilli from './chilli.svg';
import leaf from './leaf.svg';
import laddu from './laddu.svg';

const ideas = [
  {
    icon: chilli,
    title: 'Spicy under ₹300',
    text: 'Show me something spicy under ₹300.',
  },
  {
    icon: leaf,
    title: 'A light lunch',
    text: 'What would you suggest for a light lunch?',
  },
  {
    icon: laddu,
    title: 'Something sweet',
    text: 'Find me a dessert under ₹150.',
  },
];

export function RequestDraft({
  busy,
  disabled,
  showIdeas,
  onSend,
}: {
  busy: boolean;
  disabled: boolean;
  showIdeas: boolean;
  onSend: (message: string) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>(
    'idle',
  );

  function edit(value: string) {
    setText(value);
    setCopyState('idle');
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text.trim());
      setCopyState('copied');
    } catch {
      input.current?.select();
      setCopyState('error');
    }
  }

  function send() {
    if (!text.trim() || busy || disabled) return;
    onSend(text.trim());
    edit('');
    input.current?.focus();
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
          onChange={(event) => edit(event.target.value)}
        />
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            className="inline-flex min-h-11 items-center gap-2 text-sm text-coffee/75 enabled:hover:text-terracotta disabled:opacity-55"
            disabled={!text.trim()}
            onClick={() => void copy()}
          >
            {copyState === 'copied' ? (
              <Check size={16} aria-hidden />
            ) : (
              <Copy size={16} aria-hidden />
            )}
            {copyState === 'copied' ? 'Copied' : 'Copy draft'}
          </button>
          <span role="status" className="text-sm">
            {copyState === 'error' && 'Copy the selected text manually.'}
          </span>
          <Button
            className="shrink-0"
            disabled={!text.trim() || busy || disabled}
            onClick={send}
          >
            {busy ? 'Sending…' : 'Send'} <ArrowUp size={18} aria-hidden />
          </Button>
        </div>
      </div>
      {showIdeas && (
        <div className="mt-5 flex flex-wrap justify-center gap-2 sm:gap-3">
          {ideas.map((idea) => (
            <Button
              key={idea.title}
              variant="outline"
              onClick={() => {
                edit(idea.text);
                input.current?.focus();
              }}
            >
              <img
                src={idea.icon}
                width="30"
                height="24"
                className="w-6 sm:w-7.5"
                alt=""
              />
              {idea.title}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}
