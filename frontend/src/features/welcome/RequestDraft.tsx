import { Check, Copy } from 'lucide-react';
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

export function RequestDraft() {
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

  return (
    <section className="w-full" aria-label="Draft a request">
      <div className="rounded-3xl border border-[#ce9b67] bg-porcelain p-4 shadow-[0_5px_12px_#75460c0c] focus-within:ring-2 focus-within:ring-terracotta sm:p-5">
        <textarea
          aria-label="Your food request"
          placeholder="Tell Genie what you feel like eating…"
          className="block w-full resize-none text-base outline-none placeholder:text-[#856a58] sm:text-lg"
          maxLength={1000}
          rows={2}
          ref={input}
          value={text}
          onChange={(event) => edit(event.target.value)}
        />
        <div className="mt-1 flex items-center justify-end gap-3">
          <span role="status" className="text-sm">
            {copyState === 'error' && 'Copy the selected text manually.'}
            {copyState === 'copied' && 'Copied'}
          </span>
          <Button
            className="shrink-0"
            disabled={!text.trim()}
            onClick={() => void copy()}
          >
            {copyState === 'copied' ? (
              <Check size={17} aria-hidden />
            ) : (
              <Copy size={17} aria-hidden />
            )}
            Copy draft
          </Button>
        </div>
      </div>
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
    </section>
  );
}
