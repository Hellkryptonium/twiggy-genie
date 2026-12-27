import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRight, Eye, EyeOff } from 'lucide-react';
import { useRef, useState } from 'react';
import tiffin from '../../assets/tiffin.webp';
import { Button } from '../../components/ui/Button';
import { postAuth, sessionQuery } from './session';

function textField(fields: FormData, key: string) {
  const value = fields.get(key);
  return typeof value === 'string' ? value : '';
}

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const signup = mode === 'signup';
  const form = useRef<HTMLFormElement>(null);
  const [visible, setVisible] = useState(false);
  const client = useQueryClient();
  const auth = useMutation({
    networkMode: 'always',
    // Read the fields at submission. Passwords never become mutation variables.
    mutationFn: async (method: 'demo' | 'email') => {
      if (method === 'demo') return postAuth('demo');
      const fields = new FormData(form.current!);
      const name = textField(fields, 'name').trim();
      if (signup && !name) throw new Error('Please enter your name.');
      await postAuth(signup ? 'sign-up/email' : 'sign-in/email', {
        ...(signup && { name }),
        email: textField(fields, 'email').trim(),
        password: textField(fields, 'password'),
      });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: sessionQuery.queryKey });
      if (client.getQueryData(sessionQuery.queryKey) === null)
        throw new Error('Please enable cookies and sign in again.');
    },
  });
  const demo = auth.variables === 'demo';
  const action = signup ? 'Create account' : 'Sign in';

  return (
    <main className="mx-auto grid w-full max-w-5xl grow content-center items-center gap-2 py-4 md:grid-cols-2 md:gap-12 md:py-8">
      <img
        src={tiffin}
        width="1536"
        height="1024"
        fetchPriority="high"
        alt=""
        className="mx-auto w-[clamp(7rem,18svh,13rem)] md:w-full"
      />
      <section className="mx-auto w-full max-w-sm">
        <h1 className="text-center font-display text-[clamp(2.2rem,5.4vw,3.2rem)] leading-tight font-extrabold tracking-[-0.045em] md:text-left">
          {signup ? (
            <>
              Join <em className="text-terracotta">Twiggy Genie</em>
            </>
          ) : (
            <>
              Meet <em className="text-terracotta">Genie</em>
            </>
          )}
        </h1>
        {signup ? (
          <p className="mt-2 mb-6 text-center text-coffee/75 md:text-left">
            Create an account to get started.
          </p>
        ) : (
          <>
            <p className="mt-2 text-center text-sm text-coffee/80 md:text-left md:text-base">
              Bengaluru · Vegetarian · ₹600 · No peanuts
            </p>
            <Button
              className="mt-4 h-12 w-full text-base"
              disabled={auth.isPending}
              onClick={() => auth.mutate('demo')}
            >
              {demo && auth.isPending ? 'Starting demo…' : 'Try demo'}
              <ArrowRight size={18} aria-hidden />
            </Button>
            <p className="mt-2 text-center text-sm text-coffee/75">
              Private session · Up to 24 hours · Simulated orders
            </p>
            {demo && auth.isError && (
              <p
                role="alert"
                className="mt-2 text-sm font-medium text-terracotta"
              >
                {auth.error.message}
              </p>
            )}
            <div className="my-4 flex items-center gap-3 text-sm text-coffee/70">
              <span className="h-px grow bg-sand" /> or sign in
              <span className="h-px grow bg-sand" />
            </div>
          </>
        )}
        <form
          method="post"
          ref={form}
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!auth.isPending) auth.mutate('email');
          }}
          onChange={() => {
            if (auth.isError) auth.reset();
          }}
        >
          {signup && (
            <div>
              <label htmlFor="name" className="text-sm font-semibold">
                Name
              </label>
              <input
                id="name"
                name="name"
                autoComplete="name"
                placeholder="Your name"
                required
                maxLength={100}
                readOnly={auth.isPending}
                className="field"
              />
            </div>
          )}
          <div>
            <label htmlFor="email" className="text-sm font-semibold">
              Email address
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              required
              readOnly={auth.isPending}
              className="field"
            />
          </div>
          <div>
            <label htmlFor="password" className="text-sm font-semibold">
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                name="password"
                type={visible ? 'text' : 'password'}
                autoComplete={signup ? 'new-password' : 'current-password'}
                placeholder={signup ? 'At least 8 characters' : 'Your password'}
                minLength={signup ? 8 : undefined}
                maxLength={signup ? 128 : undefined}
                required
                readOnly={auth.isPending}
                className="field pr-13"
              />
              <button
                type="button"
                className="absolute right-1 bottom-0 grid size-12 place-items-center rounded-full text-coffee/70 hover:text-terracotta"
                aria-label={visible ? 'Hide password' : 'Show password'}
                onClick={() => setVisible(!visible)}
              >
                {visible ? <EyeOff size={19} /> : <Eye size={19} />}
              </button>
            </div>
          </div>
          {!demo && auth.isError && (
            <p role="alert" className="text-sm font-medium text-terracotta">
              {auth.error.message}
            </p>
          )}
          <Button
            type="submit"
            variant={signup ? 'primary' : 'outline'}
            className="mt-2 h-12 w-full text-base"
            disabled={auth.isPending}
          >
            {!demo && auth.isPending
              ? signup
                ? 'Creating account…'
                : 'Signing in…'
              : action}
            <ArrowRight size={18} aria-hidden />
          </Button>
        </form>
        <p className="mt-6 text-center text-sm">
          {signup ? 'Already have an account?' : 'New to Twiggy Genie?'}{' '}
          <Link
            to={signup ? '/login' : '/signup'}
            className="font-bold text-terracotta underline-offset-4 hover:underline"
          >
            {signup ? 'Sign in' : 'Sign up'}
          </Link>
        </p>
      </section>
    </main>
  );
}
